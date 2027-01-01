/**
 * Buying a course and joining a free one, on the course's page.
 *
 * The payment window is a stand-in for Razorpay's (see
 * support/fake-razorpay-checkout.js), but everything around it is real: the
 * order is made by the API, the payment is signed with the gateway's
 * secret, and the API checks that signature before it opens the course.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import {
  expect,
  expectNoVideo,
  expectVideoToPlay,
  lessonInList,
  openCoursePage,
  openLesson,
  test,
  type TestCourse,
} from "./support/test";

function pricing(page: Page) {
  return page.getByRole("region", { name: "Course pricing and enrollment" });
}

function progress(page: Page) {
  return page.getByRole("region", { name: "Your progress in this course" });
}

/** "Your enrollment", under the learner's progress on the course's page. */
async function expectEnrolment(page: Page) {
  await expect(progress(page)).toContainText("Your enrollment");
  await expect(progress(page)).toContainText("Enrolled on");
  await expect(progress(page)).toContainText("Order #");
  await expect(
    progress(page).getByRole("link", { name: "Invoice" }),
  ).toBeVisible();
  await expect(progress(page)).toContainText("Your pace");
}

function paymentWindow(page: Page) {
  return page.getByRole("dialog", { name: "Payment window" });
}

/** On the lesson page, every lesson of the course is open. */
async function expectWholeCourseOpen(page: Page, course: TestCourse) {
  await expect(page).toHaveURL(new RegExp(`/learn/${course.slug}/`, "u"));
  for (const lessonNumber of [1, 2, 3]) {
    await expect(lessonInList(page, lessonNumber)).not.toHaveAccessibleName(
      /\blocked\b/u,
    );
  }
}

test("a learner buys a paid course: the payment window asks for its price, and after paying every lesson plays", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "TypeScript Pro",
    price: 1299,
  });
  await academy.signedInLearner("buyer");

  await openCoursePage(page, course);
  await expect(pricing(page)).toContainText("₹1,299");
  await pricing(page).getByRole("button", { name: "Pay Now" }).click();

  // The gateway is asked for exactly the course's price.
  await expect(paymentWindow(page)).toContainText("Amount: ₹1,299");
  // The one-time payment's window is opened with these and nothing more.
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { journeyRazorpayOptions: string[] })
          .journeyRazorpayOptions,
    ),
  ).toEqual([
    "amount",
    "currency",
    "description",
    "handler",
    "key",
    "modal",
    "name",
    "order_id",
    "prefill",
    "timeout",
  ]);
  await paymentWindow(page).getByRole("button", { name: "Pay" }).click();

  // Paid: the app takes the learner into the course, all of it open.
  await expectWholeCourseOpen(page, course);
  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
});

test("after buying, the course is in the learner's courses and purchases, and is not offered for sale again", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Docker Essentials",
    price: 799,
  });
  await academy.signedInLearner("owner");
  await openCoursePage(page, course);
  await pricing(page).getByRole("button", { name: "Pay Now" }).click();
  await paymentWindow(page).getByRole("button", { name: "Pay" }).click();
  await expectWholeCourseOpen(page, course);

  // The course's page now shows their progress and their purchase, not a
  // price.
  await openCoursePage(page, course);
  await expect(progress(page)).toBeVisible();
  await expectEnrolment(page);
  await expect(pricing(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pay Now" })).toHaveCount(0);

  // Courses → Enrolled lists it.
  await page.goto("/courses/enrolled");
  await expect(
    page.getByRole("heading", { name: "Docker Essentials" }),
  ).toBeVisible();

  // Purchase History has the payment.
  await page.goto("/purchase-history");
  const purchases = page.getByRole("main", { name: "Purchase History" });
  await expect(purchases).toContainText("Docker Essentials");
  await expect(purchases).toContainText("₹799");
  await expect(purchases).toContainText("Completed");
  await expect(purchases).toContainText("Invoice");
});

test("a learner who opens a bought course from their courses sees their progress and their purchase on its page", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Kubernetes Basics",
    price: 1499,
  });
  await academy.signedInLearner("returning");
  await openCoursePage(page, course);
  await pricing(page).getByRole("button", { name: "Pay Now" }).click();
  await paymentWindow(page).getByRole("button", { name: "Pay" }).click();
  await expectWholeCourseOpen(page, course);

  // Opened from inside the app (no reload): the page has only what the app
  // already knows, and the rest comes after.
  await page.goto("/courses/enrolled");
  // From the keyboard: the card's progress and button lie over the middle of
  // this link, which is where a click would land.
  await page
    .getByRole("link", { name: "View course overview for Kubernetes Basics" })
    .press("Enter");
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.slug}/overview`, "u"),
  );
  await expect(progress(page)).toBeVisible();
  await expectEnrolment(page);
  await expect(page.getByRole("button", { name: "Pay Now" })).toHaveCount(0);
});

test("closing the payment window charges nothing: the course stays locked, and the learner can still buy it", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ price: 499 });
  await academy.signedInLearner("changed_mind");

  await openCoursePage(page, course);
  await pricing(page).getByRole("button", { name: "Pay Now" }).click();
  await paymentWindow(page).getByRole("button", { name: "Cancel" }).click();

  // Still on the course's page, still for sale, still locked.
  await expect(paymentWindow(page)).toBeHidden();
  await expect(
    pricing(page).getByRole("button", { name: "Pay Now" }),
  ).toBeEnabled();
  await openLesson(page, course, 2);
  await expect(
    page.getByRole("alert").getByRole("heading", { name: "Ready to dive in?" }),
  ).toBeVisible();
  await expectNoVideo(page);

  // Purchase History shows the attempt, with no money taken.
  await page.goto("/purchase-history");
  const purchases = page.getByRole("main", { name: "Purchase History" });
  await expect(purchases).toContainText(course.title);
  await expect(purchases).toContainText("No payment taken");
  await expect(purchases).not.toContainText("Completed");

  // They come back and pay this time.
  await openCoursePage(page, course);
  await pricing(page).getByRole("button", { name: "Pay Now" }).click();
  await paymentWindow(page).getByRole("button", { name: "Pay" }).click();
  await expectWholeCourseOpen(page, course);
});

test("a payment found after its window was closed is waited for once, also when 'Pay Now' is pressed again", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ price: 599 });
  await academy.signedInLearner("late_payment");
  // The server keeps the order of a closed window: its payment may still
  // come. Stood in, as the test gateway knows of none.
  await page.route(/\/checkout\/orders\/[^/]+\/release$/u, (route) =>
    route.fulfill({
      json: { success: true, data: { released: false, status: "pending" } },
    }),
  );
  let charged = false;
  let opens = false;
  let looks = 0;
  await page.route(/\/v1\/orders\/[^/?]+$/u, async (route) => {
    looks += 1;
    const response = await route.fetch();
    const body = await response.json();
    body.data.status = opens ? "paid" : "pending";
    await route.fulfill({ response, json: body });
  });
  await page.route(/\/checkout\/orders$/u, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (charged) body.data.order.status = "paid";
    await route.fulfill({ response, json: body });
  });

  await openCoursePage(page, course);
  await pricing(page).getByRole("button", { name: "Pay Now" }).click();
  await paymentWindow(page).getByRole("button", { name: "Cancel" }).click();
  await expect(pricing(page)).toContainText(
    "The payment window closed before we heard back from it.",
  );

  charged = true;
  await pricing(page).getByRole("button", { name: "Pay Now" }).click();
  await expect(pricing(page)).toContainText("Payment received");
  // One look at the order every five seconds, not two.
  looks = 0;
  await page.waitForTimeout(11_000);
  expect(looks).toBeLessThanOrEqual(3);

  opens = true;
  await expect(page).toHaveURL(new RegExp(`/learn/${course.slug}`, "u"));
});

/** What the payment window was opened with, besides the order. */
function windowConfig(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { journeyRazorpayConfig: unknown })
        .journeyRazorpayConfig,
  );
}

test("'Pay with EMI' opens the payment window on EMI: after closing it, 'Pay Now' works as ever, and paying by EMI opens the course", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ price: 12000 });
  await academy.signedInLearner("instalments");
  await openCoursePage(page, course);
  const emi = pricing(page).getByRole("button", { name: "Pay with EMI" });
  const emiOnly = {
    display: {
      blocks: {
        emi: { name: "Pay with EMI", instruments: [{ method: "emi" }] },
      },
      sequence: ["block.emi"],
      preferences: { show_default_blocks: false },
    },
  };

  await emi.click();
  await expect(paymentWindow(page)).toContainText("Amount: ₹12,000");
  expect(await windowConfig(page)).toEqual(emiOnly);
  await paymentWindow(page).getByRole("button", { name: "Cancel" }).click();
  await expect(pricing(page)).toContainText(
    "closed before the payment was completed",
  );

  await pricing(page).getByRole("button", { name: "Pay Now" }).click();
  await expect(paymentWindow(page)).toBeVisible();
  expect(await windowConfig(page)).toBeNull();
  await paymentWindow(page).getByRole("button", { name: "Cancel" }).click();

  await emi.click();
  await expect(paymentWindow(page)).toBeVisible();
  expect(await windowConfig(page)).toEqual(emiOnly);
  await paymentWindow(page).getByRole("button", { name: "Pay" }).click();
  await expectWholeCourseOpen(page, course);
});

test("'Pay with EMI' is offered from ₹1,500, and for rupees only", async ({
  page,
  academy,
}) => {
  const below = await academy.createCourse({ price: 1499 });
  const from = await academy.createCourse({ price: 1500 });
  const dollars = await academy.createCourse({ price: 2000 });
  await academy.signInAsAdmin();
  const saved = await page.request.put(`${API}/courses/${dollars.id}/pricing`, {
    data: { price: 2000, salePrice: 2000, currency: "USD" },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  await academy.signedInLearner("emilimits");
  const emi = pricing(page).getByRole("button", { name: "Pay with EMI" });
  const payNow = pricing(page).getByRole("button", { name: "Pay Now" });

  await openCoursePage(page, from);
  await expect(emi).toBeVisible();
  for (const [course, price] of [
    [below, "₹1,499"],
    [dollars, "$2,000"],
  ] as const) {
    await openCoursePage(page, course);
    // The price is in: until then the button's place is only held.
    await expect(pricing(page)).toContainText(price);
    await expect(payNow).toBeVisible();
    await expect(emi).toHaveCount(0);
  }
});

test("a free course: 'Enroll for Free' opens every lesson at once, with no payment window", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Git Basics",
    pricing: "free",
  });
  await academy.signedInLearner("free_rider");

  await openCoursePage(page, course);
  await expect(pricing(page)).toContainText("Free");
  await pricing(page).getByRole("button", { name: "Enroll for Free" }).click();

  await expectWholeCourseOpen(page, course);
  await expect(paymentWindow(page)).toHaveCount(0);
  await openLesson(page, course, 3);
  await expectVideoToPlay(page);
});

test("a visitor who presses 'Pay Now' is asked to sign in first, and no payment window opens", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ price: 999 });

  await openCoursePage(page, course);
  await pricing(page).getByRole("button", { name: "Pay Now" }).click();

  await expect(
    page.getByRole("dialog").getByRole("textbox", { name: "Email" }),
  ).toBeVisible();
  await expect(paymentWindow(page)).toHaveCount(0);
});

test("a course only staff can give is neither for sale nor free to join", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Invite Only",
    pricing: "free",
    access: "restricted",
  });
  await academy.signedInLearner("uninvited");

  await openCoursePage(page, course);
  await expect(
    page.getByRole("heading", { name: "Invite Only" }),
  ).toBeVisible();
  // The price box says how to get in instead of offering a way to pay.
  await expect(pricing(page)).toContainText(
    "Enrollment in this course is by invitation.",
  );
  await expect(page.getByRole("button", { name: "Pay Now" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Enroll for Free" }),
  ).toHaveCount(0);

  await openLesson(page, course, 2);
  await expect(page.getByRole("alert")).toBeVisible();
  await expectNoVideo(page);
});

for (const closed of [true, false]) {
  test(`a number ${closed ? "checked after its pop-up was closed starts no payment" : "checked in its pop-up goes on to payment"}`, async ({
    page,
    academy,
  }) => {
    const course = await academy.createCourse({ price: 999 });
    await academy.signedInLearner("phone");
    // The first order is refused for want of a number; the codes are stood in.
    let orders = 0;
    await page.route("**/v1/checkout/orders", async (route) => {
      orders += 1;
      if (orders > 1) return route.fallback();
      return route.fulfill({
        status: 403,
        json: {
          success: false,
          error: {
            code: "PHONE_VERIFICATION_REQUIRED",
            message: "Verify your mobile number first.",
          },
        },
      });
    });
    await page.route("**/v1/auth/me/phone/otp/send", (route) =>
      route.fulfill({
        json: {
          success: true,
          data: { message: "Sent.", codeExpiresInSeconds: 600, channel: "sms" },
        },
      }),
    );
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/v1/auth/me/phone/otp/verify", async (route) => {
      await gate;
      await route.fulfill({
        json: { success: true, data: { message: "Verified." } },
      });
    });

    await openCoursePage(page, course);
    await pricing(page).getByRole("button", { name: "Pay Now" }).click();
    const popUp = page.locator("[data-phone-verification-dialog]");
    await popUp
      .getByRole("textbox", { name: /number/iu })
      .fill("9876543210", { timeout: 60_000 });
    await popUp.getByRole("button", { name: "Send code" }).click();
    const sent = page.waitForRequest("**/v1/auth/me/phone/otp/verify");
    const checked = page.waitForResponse("**/v1/auth/me/phone/otp/verify");
    await popUp
      .getByRole("textbox", { name: "Verification code" })
      .fill("123456");
    await sent;

    if (closed) {
      await page.keyboard.press("Escape");
      await expect(popUp).toBeHidden();
    }
    release();
    await (await checked).finished();

    if (!closed) {
      await expect(paymentWindow(page)).toContainText("Amount: ₹999");
      return;
    }
    // Time for the answer to have started an order, had it been going to.
    await page.waitForTimeout(2000);
    expect(orders).toBe(1);
    await expect(paymentWindow(page)).toBeHidden();
  });
}
