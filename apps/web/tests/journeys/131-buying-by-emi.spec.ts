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
  await plan.getByRole("button", { name: "Pay EMI 2" }).click();
  await expect(paymentWindow).toContainText("Amount: ₹1,000");
  await paymentWindow.getByRole("button", { name: "Pay" }).click();
  await expect(plan).toContainText("EMI 2 of 3 paid");

  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  await openLesson(page, course, 3);
  await expect(page.getByRole("alert")).toContainText("Opens with EMI 3");

  await page.goto("/purchase-history");
  await expect(
    page.getByRole("main", { name: "Purchase History" }),
  ).toContainText("EMI 2 of 3");
});
