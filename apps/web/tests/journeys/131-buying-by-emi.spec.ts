/**
 * Buying a course by the academy's own EMI: the first payment opens the
 * first part of the course, the next one the next part. The payment window
 * is the stand-in for Razorpay's; the order, the signature check and the
 * lesson lock are the API's own.
 */
import {
  expect,
  expectNoVideo,
  expectVideoToPlay,
  openCoursePage,
  openLesson,
  test,
} from "./support/test";

test("a learner buys a course by EMI: each payment opens the next part", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Rust by EMI",
    price: 3000,
    lessons: [{ section: 1 }, { section: 2 }, { section: 3 }],
  });
  await academy.signedInLearner("emi_buyer");
  const pricing = page.getByRole("region", {
    name: "Course pricing and enrollment",
  });
  const plan = page.getByRole("region", { name: "EMI", exact: true });
  const paymentWindow = page.getByRole("dialog", { name: "Payment window" });

  await openCoursePage(page, course);
  await pricing.getByRole("button", { name: /^Pay with 3 EMIs/u }).click();
  const offer = page.getByRole("dialog", { name: "Pay with 3 EMIs" });
  await expect(offer).toContainText("₹3,000");
  await offer.getByRole("button", { name: "Pay ₹1,000 now" }).click();
  await expect(paymentWindow).toContainText("Amount: ₹1,000");
  await paymentWindow.getByRole("button", { name: "Pay" }).click();

  // The first part is open, the second says which EMI opens it.
  await expect(page).toHaveURL(new RegExp(`/learn/${course.slug}/`, "u"));
  await expectVideoToPlay(page);
  await openLesson(page, course, 2);
  await expect(page.getByRole("alert")).toContainText("Opens with EMI 2");
  await expectNoVideo(page);

  await openCoursePage(page, course);
  await expect(plan).toContainText("EMI 1 of 3 paid");
  // EMI 2 is first refused for want of a verified number (the codes are
  // stood in); once it is verified, the same EMI goes on to payment.
  let asked = false;
  await page.route("**/v1/checkout/orders", (route) => {
    if (asked) return route.fallback();
    asked = true;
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
  await page.route("**/v1/auth/me/phone/otp/*", (route) =>
    route.fulfill({
      json: {
        success: true,
        data: { message: "Done.", codeExpiresInSeconds: 600, channel: "sms" },
      },
    }),
  );
  await plan.getByRole("button", { name: "Pay EMI 2" }).click();
  const popUp = page.locator("[data-phone-verification-dialog]");
  await popUp
    .getByRole("textbox", { name: /number/iu })
    .fill("9876543210", { timeout: 60_000 });
  await popUp.getByRole("button", { name: "Send code" }).click();
  await popUp
    .getByRole("textbox", { name: "Verification code" })
    .fill("123456");
  await expect(paymentWindow).toContainText("Amount: ₹1,000");
  await paymentWindow.getByRole("button", { name: "Pay" }).click();
  await expect(plan).toContainText("EMI 2 of 3 paid");

  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  // While the page does not yet know which EMI opens a locked lesson, it is
  // not said to need the whole course. The lesson list is what tells it.
  const listUrl = /\/(curriculum|overview)$/u;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(
    (url) => url.pathname.startsWith("/v1/") && listUrl.test(url.pathname),
    async (route) => {
      await held;
      await route.continue();
    },
  );
  await page.evaluate(() => sessionStorage.clear());
  const refused = page.waitForResponse(
    (response) => response.url().includes("/playback") && !response.ok(),
  );
  const accessKnown = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith("/access"),
  );
  await openLesson(page, course, 3);
  await Promise.all([refused, accessKnown]);
  // Time for the refusal to be drawn, had it been going to be.
  await page.waitForTimeout(1500);
  await expect(page.getByText("Ready to dive in?")).toHaveCount(0);
  await expect(page.getByText("Get the full course")).toHaveCount(0);
  answer();
  await expect(page.getByRole("alert")).toContainText("Opens with EMI 3");
  await page.unrouteAll({ behavior: "ignoreErrors" });

  await page.goto("/purchase-history");
  await expect(
    page.getByRole("main", { name: "Purchase History" }),
  ).toContainText("EMI 2 of 3");
});
