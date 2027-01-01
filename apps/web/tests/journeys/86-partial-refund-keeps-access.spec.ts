/**
 * The refund form says a student keeps access after a partial refund. That
 * holds also when another refund, made meanwhile, returns the rest.
 */
import type { Order } from "@veolms/contracts";

import { PORTS } from "./support/ports";
import {
  expect,
  expectVideoToPlay,
  openCoursePage,
  openLesson,
  openSecondBrowser,
  test,
} from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

test("a partial refund keeps the course open, also when another refund returned the rest", async ({
  page,
  academy,
  browser,
}) => {
  const course = await academy.createCourse({
    title: `Refunded in parts ${Date.now()}`,
    price: 499,
  });
  await academy.signedInLearner("refunded");
  await openCoursePage(page, course);
  await page
    .getByRole("region", { name: "Course pricing and enrollment" })
    .getByRole("button", { name: "Pay Now" })
    .click();
  await page
    .getByRole("dialog", { name: "Payment window" })
    .getByRole("button", { name: "Pay" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/learn/${course.slug}/`, "u"));

  const staff = await openSecondBrowser(browser, await academy.adminSession());
  await staff.page.setViewportSize({ width: 1440, height: 900 });
  await staff.page.goto("/orders?status=all");
  await staff.page.getByText(course.title).first().click({ timeout: 60_000 });
  await staff.page.getByRole("button", { name: "Refund", exact: true }).click();
  const form = staff.page.getByRole("dialog", { name: "Issue Refund" });
  await form.getByRole("button", { name: /^Partial Refund/u }).click();
  await form.getByLabel(/^Refund Amount/u).fill("100");
  await expect(
    form.getByRole("checkbox", {
      name: "The student keeps access after a partial refund",
    }),
  ).toBeChecked();

  // Someone else returns the other 399 while this form is open.
  const readOrder = async () =>
    (
      (await (await page.request.get(`${API}/orders`)).json()).data
        .orders as Order[]
    )[0]!;
  const order = await readOrder();
  const rest = await staff.page.request.post(
    `${API}/orders/${order.id}/refund`,
    { data: { amount: 39_900, preserveAccess: true } },
  );
  expect(rest.ok(), await rest.text()).toBe(true);

  await form.getByRole("button", { name: "Confirm Refund" }).click();
  await expect(form).toBeHidden();
  expect((await readOrder()).status).toBe("refunded");
  await staff.context.close();

  // Not lesson 2: the page the student was on had fetched that one already.
  await openLesson(page, course, 3);
  await expectVideoToPlay(page);
});
