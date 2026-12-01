/**
 * PayGlocal, the second payment gateway: an administrator connects it in
 * Platform → Payments and gives it the payments from outside India, and a
 * buyer abroad pays on PayGlocal's own page.
 *
 * That page is a stand-in (see support/fake-payglocal-page.html); the API
 * asks the test server's PayGlocal how each payment ended, over PayGlocal's
 * own protocol, and nothing else opens a course.
 */
import type { Browser, Page } from "@playwright/test";

import { WEB_URL } from "./support/ports";
import {
  expect,
  expectNoVideo,
  expectVideoToPlay,
  openCoursePage,
  openLesson,
  openSecondBrowser,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

function pricing(page: Page) {
  return page.getByRole("region", { name: "Course pricing and enrollment" });
}

function razorpayWindow(page: Page) {
  return page.getByRole("dialog", { name: "Payment window" });
}

function payGlocalPage(page: Page) {
  return page.getByRole("heading", { name: "PayGlocal payment page" });
}

/** What the page a buyer comes back to ends up saying. */
async function expectResult(page: Page, title: string) {
  await expect(page).toHaveURL(new RegExp(`^${WEB_URL}/payment/`, "u"));
  // The app starts anew after another site's page, then asks the server.
  await expect(
    page.getByRole("heading", { name: title, exact: true }),
  ).toBeVisible({ timeout: 45_000 });
}

/** Ends the payment on PayGlocal's page: what the server then answers. */
async function finishPayment(page: Page, button: "Pay" | "Cancel") {
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/checkout\/orders\/[^/]+\/confirm$/u.test(
        new URL(response.url()).pathname,
      ),
    { timeout: 60_000 },
  );
  await page.getByRole("button", { name: button, exact: true }).click();
  const { data } = (await (await answered).json()) as {
    data: { outcome: string };
  };
  return data.outcome;
}

/** A new learner, in a browser outside India. */
async function learnerAbroad(browser: Browser, academy: Academy) {
  return await openSecondBrowser(
    browser,
    await academy.createLearner("abroad"),
    "US",
  );
}

/** From the course's page to PayGlocal's. */
async function goToPay(page: Page, course: TestCourse) {
  await openCoursePage(page, course);
  await expect(pricing(page)).toContainText("$19");
  await pricing(page).getByRole("button", { name: "Pay Now" }).click();
  await expect(payGlocalPage(page)).toBeVisible();
}

async function pay(page: Page) {
  expect(await finishPayment(page, "Pay")).toBe("paid");
  await expectResult(page, "Payment successful");
}

async function expectCourseLocked(page: Page, course: TestCourse) {
  await openLesson(page, course, 2);
  await expect(
    page.getByRole("alert").getByRole("heading", { name: "Ready to dive in?" }),
  ).toBeVisible();
  await expectNoVideo(page);
}

async function openPaymentSettings(page: Page) {
  await page.goto("/platform/payments");
  await expect(
    page.getByRole("heading", { name: "Who takes which payments" }),
  ).toBeVisible();
}

function connected(page: Page) {
  return page.getByText("PayGlocal connected", { exact: true });
}

/** Fills the connect form with what PayGlocal's test dashboard gives. */
async function connectInSettings(
  page: Page,
  credentials: Awaited<ReturnType<Academy["payGlocalCredentials"]>>,
) {
  await page.getByRole("button", { name: "Connect PayGlocal" }).click();
  await page
    .getByRole("textbox", { name: "Merchant ID" })
    .fill(credentials.merchantId);
  // Named as PayGlocal names the files: the key IDs are read from there.
  await page.getByLabel("PayGlocal public key file").setInputFiles({
    name: `${credentials.publicKeyId}_payglocal_mid.pem`,
    mimeType: "application/x-pem-file",
    buffer: Buffer.from(credentials.publicKey),
  });
  await page.getByLabel("Your private key file").setInputFiles({
    name: `${credentials.privateKeyId}_${credentials.merchantId}.pem`,
    mimeType: "application/x-pem-file",
    buffer: Buffer.from(credentials.privateKey),
  });
  await page.getByRole("button", { name: "Check and connect" }).click();
}

async function chooseForAbroad(page: Page, gateway: RegExp) {
  // A menu closes when the page scrolls, as it may still be doing after the
  // form above: opened again then, as a person would.
  const option = page.getByRole("option", { name: gateway });
  await expect(async () => {
    await page
      .getByRole("button", { name: /Payments from outside India/u })
      .click();
    await expect(option).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await option.click();
}

async function disconnectInSettings(page: Page) {
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Disconnect", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

// Each test starts with PayGlocal not connected, and leaves it so: the other
// files' payments are Razorpay's.
test.beforeEach(async ({ academy }) => {
  // Two or three people in browsers of their own, leaving the app and coming
  // back: each return loads the whole app again.
  test.slow();
  await academy.disconnectPayGlocal();
});
test.afterEach(({ academy }) => academy.disconnectPayGlocal());

test("an administrator connects PayGlocal and gives it the payments from abroad: a buyer abroad pays on its page, one in India in Razorpay's window", async ({
  page,
  academy,
  browser,
}) => {
  const course = await academy.createDollarCourse({
    title: "Rust Abroad",
    price: 1899,
    dollars: 19,
  });
  await academy.signInAsAdmin();
  await openPaymentSettings(page);
  await connectInSettings(page, await academy.payGlocalCredentials());
  await expect(connected(page)).toBeVisible();
  await chooseForAbroad(page, /^PayGlocal/u);
  await expect(
    page.getByText("Payments from outside India go to PayGlocal from now on."),
  ).toBeVisible();

  // Both are kept.
  await page.reload();
  await expect(connected(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Payments from outside India/u }),
  ).toContainText("PayGlocal");

  const abroad = await learnerAbroad(browser, academy);
  try {
    await goToPay(abroad.page, course);
    await pay(abroad.page);
    await abroad.page.getByRole("button", { name: "Start learning" }).click();
    await expect(abroad.page).toHaveURL(/\/learn\//u);
    await openLesson(abroad.page, course, 2);
    await expectVideoToPlay(abroad.page);
  } finally {
    await abroad.context.close();
  }

  const inIndia = await openSecondBrowser(
    browser,
    await academy.createLearner("in_india"),
    "IN",
  );
  try {
    await openCoursePage(inIndia.page, course);
    await expect(pricing(inIndia.page)).toContainText("₹1,899");
    await pricing(inIndia.page)
      .getByRole("button", { name: "Pay Now" })
      .click();
    await expect(razorpayWindow(inIndia.page)).toContainText("Amount: ₹1,899");
  } finally {
    await inIndia.context.close();
  }

  // The administrator sees the sale.
  await page.goto("/orders");
  await expect(page.getByRole("main", { name: "Orders" })).toContainText(
    "Rust Abroad",
  );
});

test("cancelling on PayGlocal's page opens nothing, and trying again and paying opens the course", async ({
  academy,
  browser,
}) => {
  const course = await academy.createDollarCourse({ price: 899, dollars: 19 });
  await academy.connectPayGlocal();
  const abroad = await learnerAbroad(browser, academy);
  try {
    await goToPay(abroad.page, course);
    expect(await finishPayment(abroad.page, "Cancel")).toBe("not_paid");
    await expectResult(abroad.page, "The payment was not completed");
    await expectCourseLocked(abroad.page, course);

    await goToPay(abroad.page, course);
    await pay(abroad.page);
    await openLesson(abroad.page, course, 2);
    await expectVideoToPlay(abroad.page);
  } finally {
    await abroad.context.close();
  }
});

test("coming back from PayGlocal's page with Back buys nothing, and the course can still be bought", async ({
  academy,
  browser,
}) => {
  const course = await academy.createDollarCourse({ price: 699, dollars: 19 });
  await academy.connectPayGlocal();
  const abroad = await learnerAbroad(browser, academy);
  try {
    await goToPay(abroad.page, course);
    await abroad.page.goBack();
    await expect(
      pricing(abroad.page).getByRole("button", { name: "Pay Now" }),
    ).toBeEnabled();
    await expectCourseLocked(abroad.page, course);

    await goToPay(abroad.page, course);
    await pay(abroad.page);
  } finally {
    await abroad.context.close();
  }
});

test("a learner who opens another's payment result is told nothing about it, and it opens nothing for them", async ({
  academy,
  browser,
}) => {
  const course = await academy.createDollarCourse({
    title: "Someone Else's Course",
    price: 599,
    dollars: 19,
  });
  await academy.connectPayGlocal();
  const abroad = await learnerAbroad(browser, academy);
  const stranger = await learnerAbroad(browser, academy);
  try {
    await goToPay(abroad.page, course);
    await pay(abroad.page);

    await stranger.page.goto(new URL(abroad.page.url()).pathname);
    await expectResult(stranger.page, "We couldn’t find this order");
    await expect(stranger.page.getByText(course.title)).toHaveCount(0);
    await expectCourseLocked(stranger.page, course);
  } finally {
    await abroad.context.close();
    await stranger.context.close();
  }
});

test("keys PayGlocal does not accept are refused, and nothing is connected", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await openPaymentSettings(page);
  await connectInSettings(page, {
    ...(await academy.payGlocalCredentials()),
    merchantId: "someoneelse",
  });
  await expect(
    page.getByText(/PayGlocal (didn.t|did not) accept/u),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Connect PayGlocal" }),
  ).toBeVisible();
});

test("PayGlocal is disconnected only once no payments are given to it, and buyers abroad then pay with Razorpay", async ({
  page,
  academy,
  browser,
}) => {
  const course = await academy.createDollarCourse({ price: 999, dollars: 19 });
  await academy.connectPayGlocal();
  await academy.signInAsAdmin();
  await openPaymentSettings(page);

  await disconnectInSettings(page);
  await page.reload();
  await expect(connected(page)).toBeVisible();

  await chooseForAbroad(page, /^Automatic/u);
  await expect(
    page.getByText("Payments from outside India go to Razorpay from now on."),
  ).toBeVisible();
  await disconnectInSettings(page);
  await expect(
    page.getByRole("button", { name: "Connect PayGlocal" }),
  ).toBeVisible();

  const abroad = await learnerAbroad(browser, academy);
  try {
    await openCoursePage(abroad.page, course);
    await pricing(abroad.page).getByRole("button", { name: "Pay Now" }).click();
    await expect(razorpayWindow(abroad.page)).toBeVisible();
  } finally {
    await abroad.context.close();
  }
});
