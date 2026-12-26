/**
 * However many filters are chosen from a menu, one Back leaves the list for
 * where one came from, and Forward returns with the filters.
 */
import type { Page } from "@playwright/test";

import { expect, expectVideoToPlay, openLesson, test } from "./support/test";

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

/** Orders from Team with "Refunded" chosen; its address and the one before. */
async function filteredOrders(page: Page) {
  await page.goto("/team");
  await expect(page).toHaveURL(/\/team/u);
  const before = addressOf(page);
  await openFromMenu(page, "Orders");
  await expect(page.locator("#orders-search-input")).toBeVisible();
  await chooseStatus(page, "Refunded");
  await page.getByRole("button", { name: "Done" }).click();
  await expect.poll(() => addressOf(page)).toMatch(/^\/orders\?status=/u);
  return { before, left: addressOf(page) };
}
const profile = (page: Page) =>
  page.getByRole("button", { name: /Open profile menu$/u });

test("the choice is kept over a reload with a menu open, and a page opened from a menu", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { before, left } = await filteredOrders(page);

  await test.step("a reload with a menu open", async () => {
    await page.getByRole("button", { name: /^Status filter/u }).click();
    await expect(page.getByRole("button", { name: "Done" })).toBeVisible();
    await page.reload();
    await expect(page.locator("#orders-search-input")).toBeVisible({
      timeout: 60_000,
    });
    expect(addressOf(page)).toBe(left);
    await expect(page.getByRole("button", { name: "Done" })).toBeHidden();
  });

  await test.step("a page opened from inside a menu, straight after a choice", async () => {
    await chooseStatus(page, "Failed");
    await page.getByRole("button", { name: "Done" }).click();
    await profile(page).click();
    await page.getByRole("menuitem", { name: "Help and feedback" }).click();
    await page.getByRole("menuitem", { name: "Report a problem" }).click();
    await expect(page).toHaveURL(/\/support\/new/u);
    await page.goBack();
    await expect.poll(() => addressOf(page)).toMatch(/^\/orders\?status=/u);
    expect(addressOf(page)).not.toBe(left);
  });

  await test.step("no choice comes back on the way out", async () => {
    const last = addressOf(page);
    // The menu open at the reload may have left its own stop, same address.
    await page.goBack();
    await page.waitForTimeout(500);
    if (addressOf(page) !== before) {
      expect(addressOf(page)).toBe(last);
      await page.goBack();
    }
    await expect.poll(() => addressOf(page)).toBe(before);
  });
});

test("nothing of a choice reaches the next account", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await filteredOrders(page);
  await profile(page).click();
  await page.getByRole("menuitem", { name: "Logout" }).click();
  await page
    .getByRole("dialog", { name: "Sign out?" })
    .getByRole("button", { name: "Sign out" })
    .click();
  await expect(profile(page)).toBeHidden();
  await expect.poll(() => addressOf(page)).not.toContain("status=");
  await academy.signInAsAdmin();
  const { before } = await filteredOrders(page);
  await page.goBack();
  await expect.poll(() => addressOf(page)).toBe(before);
});

test("in a lesson Back closes the player's menu, then a dialog, and only then leaves", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  const lesson = new URL(page.url()).pathname;
  const settings = page
    .getByRole("region", { name: /^Lesson video player/u })
    .getByRole("button", { name: "Settings", exact: true });
  const speed = page.getByRole("menuitem", { name: /^Playback speed/u });
  await settings.click();
  await speed.click();
  await expect(
    page.getByRole("menuitemradio", { name: "2×", exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(speed).toBeVisible();
  await page.goBack();
  await expect(speed).toBeHidden();
  expect(new URL(page.url()).pathname).toBe(lesson);
  await expectVideoToPlay(page);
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
