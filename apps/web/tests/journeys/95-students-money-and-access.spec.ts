/**
 * The Students page where money and access are at stake: a refund amount is
 * taken as typed or refused, access is not given for ever by leaving a date
 * out, the list follows a refund, and a broken address still opens the list.
 */
import type { Order } from "@veolms/contracts";

import { PORTS, WEB_URL } from "./support/ports";
import {
  expect,
  openCoursePage,
  openSecondBrowser,
  test,
} from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

test("a refund amount with a comma is refused, and a refunded student leaves the Paid list", async ({
  page,
  academy,
  browser,
}) => {
  const course = await academy.createCourse({
    title: `Sent back ${Date.now()}`,
    price: 499,
  });
  const learner = await academy.signedInLearner("sentback");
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
  const readOrder = async () =>
    (
      (await (await page.request.get(`${API}/orders`)).json()).data
        .orders as Order[]
    )[0]!;

  const staff = await openSecondBrowser(browser, await academy.adminSession());
  await staff.page.setViewportSize({ width: 1440, height: 900 });
  // The bought course now brings a second one with it.
  const extra = await academy.createCourse({
    title: `Came along ${Date.now()}`,
  });
  const linked = await staff.page.request.post(
    `${API}/courses/${course.id}/linked-courses`,
    {
      data: { linkedCourseId: extra.id },
      headers: { origin: WEB_URL },
    },
  );
  expect(linked.status()).toBe(200);
  await staff.page.goto(
    `/students/${learner.username}?q=${learner.username}&type=paid`,
  );
  const row = staff.page.getByRole("row", {
    name: `View profile of ${learner.displayName}`,
  });
  await expect(row).toBeVisible({ timeout: 60_000 });
  await staff.page
    .getByRole("button", { name: `Actions for ${course.title}` })
    .click();
  await staff.page.getByText("Refund", { exact: true }).click();
  const box = staff.page.getByRole("dialog", {
    name: `Refund ${course.title}`,
  });
  await expect(box).toContainText(`may end too: ${extra.title}`);
  await box.getByRole("radio", { name: "Part of it" }).check();
  const amount = box.getByRole("textbox", { name: /^Amount in/u });
  await amount.fill("1,00");
  await box.getByRole("button", { name: /^Refund/u }).click();
  await expect(box.getByRole("alert")).toContainText("digits only");
  expect((await readOrder()).status).toBe("paid");

  // As when the payment provider has taken it on but not finished it.
  // Before that it refuses once: the next try must be a new refund.
  const keys: string[] = [];
  await staff.page.route(/\/v1\/orders\/[^/]+\/refund$/u, async (route) => {
    keys.push(route.request().postDataJSON().idempotencyKey);
    if (keys.length === 1)
      return route.fulfill({
        json: {
          success: true,
          data: {
            id: crypto.randomUUID(),
            amount: 100,
            currency: "INR",
            status: "failed",
          },
        },
      });
    const response = await route.fetch();
    const body = await response.json();
    body.data.status = "pending";
    await route.fulfill({ response, json: body });
  });
  await box.getByRole("radio", { name: /^Full refund/u }).check();
  await box.getByRole("button", { name: /^Refund/u }).click();
  await expect(box.getByRole("alert")).toContainText("refused this refund");
  await box.getByRole("button", { name: /^Refund/u }).click();
  await expect(box).toBeHidden();
  await expect(staff.page.getByText(/still has to finish it/u)).toBeVisible();
  expect(new Set(keys).size).toBe(2);
  // Without a reload.
  await expect(row).toHaveCount(0);
  await staff.context.close();
});

test("Lifetime access switched off with no date gives no access", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: `Dated ${Date.now()}`,
  });
  const learner = await academy.createLearner("undated");
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/students?q=${learner.username}`);
  const chooseCourse = async () => {
    await page
      .getByRole("searchbox", { name: "Search courses" })
      .fill(course.title);
    await page.getByRole("checkbox", { name: course.title }).check();
    await page.getByRole("switch", { name: "Lifetime access" }).click();
  };

  await test.step("Add student", async () => {
    await page
      .getByRole("button", { name: "Add student" })
      .first()
      .click({ timeout: 60_000 });
    const email = `undated-new-${Date.now()}@journey.test`;
    await page.getByRole("textbox", { name: "Name" }).fill("No date yet");
    await page.getByRole("textbox", { name: "Email" }).fill(email);
    await page.getByRole("button", { name: "Courses Choose courses" }).click();
    await chooseCourse();
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await page
      .getByRole("button", { name: "Add student", exact: true })
      .last()
      .click();
    await expect(page.getByRole("alert")).toContainText("last day of access");
    await expect(page).toHaveURL(/student=new/u);
    await page.getByRole("button", { name: "Cancel" }).click();
  });

  await test.step("Grant course access", async () => {
    await page
      .getByRole("row", { name: `View profile of ${learner.displayName}` })
      .click({ position: { x: 8, y: 8 } });
    await page.getByRole("button", { name: "Grant course" }).click();
    const box = page.getByRole("dialog", { name: "Grant course access" });
    await chooseCourse();
    await box.getByRole("button", { name: "Grant access" }).click();
    await expect(box.getByRole("alert")).toContainText("last day of access");
    await page.reload();
    await expect(page.getByText("No course yet").first()).toBeVisible({
      timeout: 60_000,
    });
  });
});

test("an address with a line break as its order still opens the list", async ({
  page,
  academy,
}) => {
  const learner = await academy.createLearner("linebreak");
  await academy.signInAsAdmin();
  await page.goto(`/students?q=${learner.username}&sort=%0A`);
  await expect(
    page.getByRole("button", { name: "Sort students: Recently Joined" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    page
      .getByRole("main", { name: "Students List" })
      .getByText(learner.displayName, { exact: true }),
  ).toBeVisible();
});
