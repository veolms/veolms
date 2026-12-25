/**
 * However many filters are chosen from a menu, one Back leaves the list for
 * where one came from, and Forward returns with the filters.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

const addressOf = (page: Page) => {
  const { pathname, search } = new URL(page.url());
  return `${pathname}${search}`;
};
const unique = () => Date.now().toString(36);

async function openFromMenu(page: Page, name: string) {
  const phone = page.getByRole("navigation", { name: /mobile navigation/u });
  const link = page
    .locator("aside, nav")
    .getByRole("link", { name, exact: true })
    .first();
  await expect(phone.or(link).first()).toBeVisible({ timeout: 60_000 });
  if (await link.isVisible()) return link.click();
  await page.getByRole("button", { name: /^You/u }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function chooseStatus(page: Page, status: string) {
  await page.getByRole("button", { name: /^Status filter/u }).click();
  await page.getByText(status, { exact: true }).last().click();
}

/** Orders, reached from Team, and two choices from its status menu. */
async function oneBackLeavesOrders(page: Page) {
  await page.goto("/team");
  await expect(page).toHaveURL(/\/team/u);
  const before = addressOf(page);
  await openFromMenu(page, "Orders");
  await expect(page.locator("#orders-search-input")).toBeVisible();
  const done = page.getByRole("button", { name: "Done" });
  for (const status of ["Refunded", "Failed"]) {
    const address = addressOf(page);
    await chooseStatus(page, status);
    await done.click();
    await expect(done).toBeHidden();
    await expect.poll(() => addressOf(page)).not.toBe(address);
  }
  const left = addressOf(page);

  await test.step("Back with a menu open closes only the menu", async () => {
    await page.getByRole("button", { name: /^Status filter/u }).click();
    await expect(done).toBeVisible();
    await page.goBack();
    await expect(done).toBeHidden();
    await expect.poll(() => addressOf(page)).toBe(left);
  });

  await page.goBack();
  await expect.poll(() => addressOf(page)).toBe(before);
  await page.goForward();
  await expect.poll(() => addressOf(page)).toBe(left);
}

test("one Back leaves Analytics after two choices from its menus", async ({
  page,
  academy,
}) => {
  const run = unique();
  const one = await academy.createCourse({ title: `Back one ${run}` });
  const two = await academy.createCourse({ title: `Back two ${run}` });
  await academy.signInAsAdmin();
  await page.goto("/team");
  await expect(page).toHaveURL(/\/team/u);
  const before = addressOf(page);
  await openFromMenu(page, "Analytics");
  for (const course of [one, two]) {
    await page.getByRole("button", { name: /^Course: /u }).click();
    await page.getByRole("option", { name: course.title }).click();
    await expect(
      page.getByRole("button", { name: `Course: ${course.title}` }),
    ).toBeVisible();
  }
  await expect(page).toHaveURL(new RegExp(`course=${two.id}`, "u"));

  await page.goBack();
  await expect.poll(() => addressOf(page)).toBe(before);
  await page.goForward();
  await expect(
    page.getByRole("button", { name: `Course: ${two.title}` }),
  ).toBeVisible();
});

test("one Back leaves Orders after two choices from its menus", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await oneBackLeavesOrders(page);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("one Back leaves Orders after two choices from its sheets", async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    await oneBackLeavesOrders(page);
  });
});
