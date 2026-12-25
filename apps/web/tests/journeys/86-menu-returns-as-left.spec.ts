/**
 * The menu opens a section as it was left, one-off things are not brought
 * back, links with a long id go on opening, and what was typed in a search box
 * stays out of a report.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

const menu = (page: Page, name: string) =>
  page.locator("aside, nav").getByRole("link", { name, exact: true }).first();
const addressOf = (page: Page) => {
  const { pathname, search } = new URL(page.url());
  return `${pathname}${search}`;
};

test("Orders comes back from another section with its filters, and pressing it again starts it over", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const left = "/orders?status=refunded&xs=1&q=nobody";
  await page.goto(left);
  const search = page.locator("#orders-search-input");
  await expect(search).toHaveValue("nobody", { timeout: 60_000 });

  await menu(page, "Team").click();
  await expect(page).toHaveURL(/\/team/u);
  // The link itself leads there too, for a middle click.
  await expect(menu(page, "Orders")).toHaveAttribute("href", left);
  await page.reload();
  await expect(menu(page, "Orders")).toHaveAttribute("href", left, {
    timeout: 60_000,
  });
  await menu(page, "Orders").click();
  await expect.poll(() => addressOf(page)).toBe(left);
  await expect(search).toHaveValue("nobody");

  await menu(page, "Orders").click();
  await expect.poll(() => addressOf(page)).toBe("/orders");
});

test("a tab comes back with its section lit in the menu; a form for something new does not", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/team/roles?role=new");
  await expect(page.getByRole("tab", { name: "Roles" })).toBeVisible({
    timeout: 60_000,
  });
  await menu(page, "Students").click();
  await page.waitForURL(/\/students$/u);
  // Whatever stood in the address and no page asked to keep is not kept.
  await page.goto("/students?q=nobody&token=secret&payment=paid");
  await expect(page.getByPlaceholder(/Search/u).first()).toHaveValue("nobody", {
    timeout: 60_000,
  });
  await menu(page, "Team").click();
  await expect.poll(() => addressOf(page)).toBe("/team/roles");
  await expect(menu(page, "Team")).toHaveAttribute("aria-current", "page");
  expect(
    await page.evaluate(() => JSON.stringify({ ...sessionStorage })),
  ).not.toContain("secret");
  await menu(page, "Students").click();
  await expect.poll(() => addressOf(page)).toBe("/students?q=nobody");
});

test("a link with a long id opens the person, and the menu comes back to them", async ({
  page,
  academy,
}) => {
  const learner = await academy.createLearner("longlink");
  await academy.signInAsAdmin();
  const given = await page.request.post(`${API}/team/roles`, {
    data: { name: `Role of ${learner.username}`, permissions: ["course.read"] },
  });
  const { id } = (await given.json()).data;
  await page.request.put(`${API}/team/members/${learner.userId}/roles`, {
    data: { roleIds: [id] },
  });
  await page.goto(`/team/members?person=${learner.userId}`);
  const title = page.getByRole("textbox", { name: /title/iu });
  await expect(title).toBeVisible({ timeout: 60_000 });
  await menu(page, "Students").click();
  await page.waitForURL(/\/students$/u);
  await menu(page, "Team").click();
  await expect(title).toBeVisible();
});

test("a problem reported from a searched list does not hold what was searched for", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/orders?status=refunded&q=asha%40example.com");
  await expect(page.locator("#orders-search-input")).toHaveValue(
    "asha@example.com",
    { timeout: 60_000 },
  );
  await page.getByRole("button", { name: /Open profile menu$/u }).click();
  await page.getByRole("menuitem", { name: "Help and feedback" }).click();
  await page.getByRole("menuitem", { name: "Report a problem" }).click();
  await expect(page).toHaveURL(/\/support\/new/u);
  const from = new URL(page.url()).searchParams.get("from");
  expect(from).toBe("/orders?status=refunded");
  await expect(page.getByText("asha")).toHaveCount(0);
});

test("an address with a broken value inside still opens the help screen and the report", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto(
    `/orders?status=refunded&q=asha&back=${encodeURIComponent("/\\")}&next=${encodeURIComponent("//")}&then=${encodeURIComponent("//x?q=asha")}`,
  );
  await expect(page.locator("#orders-search-input")).toHaveValue("asha", {
    timeout: 60_000,
  });
  await page.getByRole("button", { name: /Open profile menu$/u }).click();
  await page.getByRole("menuitem", { name: "Help and feedback" }).click();
  await page.getByRole("menuitem", { name: "Report a problem" }).click();
  await expect(page).toHaveURL(/\/support\/new/u);
  const from = new URL(page.url()).searchParams.get("from");
  expect(from).toMatch(/^\/orders\?status=refunded&/u);
  expect(from).not.toContain("asha");
});
