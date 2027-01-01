/**
 * The Coupons list keeps its search, filters, order and open coupon: over a
 * reload, Back and Forward, a visit to another section by either menu, and not
 * for another account.
 */
import type { Page } from "@playwright/test";

import { shortId } from "../../src/components/addressIds";
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

const DAY = 24 * 60 * 60 * 1000;

async function createCoupon(page: Page, code: string) {
  const response = await page.request.post(`${API}/coupons`, {
    data: {
      code,
      discountType: "percentage",
      discountValue: 20,
      startsAt: new Date(Date.now() - DAY).toISOString(),
      expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data.id as string;
}

/** Two coupons that one search finds. */
async function twoCoupons(page: Page) {
  const word = `K${Date.now().toString(36)}`.toUpperCase();
  await createCoupon(page, `${word}A`);
  return { word, id: await createCoupon(page, `${word}B`) };
}

const search = (page: Page) =>
  page.getByRole("textbox", { name: "Search coupons" });
const row = (page: Page, code: string) =>
  page.getByRole("button", { name: code, exact: true });
const codeField = (page: Page) =>
  page.getByRole("textbox", { name: /Coupon Code/u });
const addressOf = (page: Page) => {
  const { pathname, search: query } = new URL(page.url());
  return `${pathname}${query}`;
};

test("a search, filters, an order and an open coupon survive a reload, Back and Forward, and another section", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { word, id } = await twoCoupons(page);
  // Wide enough for the filters beside the open coupon.
  await page.setViewportSize({ width: 1900, height: 1000 });
  await page.goto("/coupons");
  await expect(row(page, `${word}B`)).toBeVisible({ timeout: 60_000 });
  const done = page.getByRole("button", { name: "Done" });
  const status = page.getByRole("button", { name: /^Status filter/u });
  const sort = page.getByRole("button", { name: /^Sort by/u });

  await search(page).pressSequentially(word, { delay: 40 });
  await expect(search(page)).toHaveValue(word);
  await status.click();
  await page.getByText("Active", { exact: true }).last().click();
  await page.getByText("Scheduled", { exact: true }).last().click();
  await done.click();
  await sort.click();
  await page.getByText("Highest discount", { exact: true }).last().click();
  await page.getByRole("switch", { name: "Reverse the order" }).click();
  await done.click();
  const filters = `?q=${word}&status=active.scheduled&sort=-discount_high`;
  await expect.poll(() => addressOf(page)).toBe(`/coupons${filters}`);

  await row(page, `${word}B`).click();
  await expect(codeField(page)).toHaveValue(`${word}B`);
  const left = `/coupons/${shortId(id)}${filters}`;
  await expect.poll(() => addressOf(page)).toBe(left);

  const asLeft = async (coupon: boolean) => {
    await expect(search(page)).toHaveValue(word, { timeout: 60_000 });
    await expect(row(page, `${word}A`)).toBeVisible();
    if (coupon) await expect(codeField(page)).toHaveValue(`${word}B`);
    else await expect(codeField(page)).toBeHidden();
  };

  await test.step("a reload", async () => {
    await page.reload();
    await asLeft(true);
    await expect(sort).toHaveAccessibleName("Sort by: Lowest discount");
  });

  await test.step("Back and Forward", async () => {
    await page.goBack();
    await asLeft(false);
    await page.goForward();
    await asLeft(true);
  });

  const menu = (name: string) =>
    page.getByRole("link", { name, exact: true }).first();
  await test.step("another section and back by the menu", async () => {
    await menu("Team").click();
    await expect(page).toHaveURL(/\/team/u);
    await menu("Coupons").click();
    await asLeft(true);
    expect(addressOf(page)).toBe(left);
    await expect(menu("Coupons")).toHaveAttribute("aria-current", "page");
  });

  await test.step("pressing Coupons while there closes the coupon, not the filters", async () => {
    await menu("Coupons").click();
    await asLeft(false);
    expect(addressOf(page)).toBe(`/coupons${filters}`);
  });

  await test.step("Back changes the search box too, and clearing the filters keeps only the order", async () => {
    await page.evaluate(() => history.pushState(history.state, "", "/coupons"));
    await page.reload();
    await expect(search(page)).toHaveValue("", { timeout: 60_000 });
    await page.goBack();
    await asLeft(false);
    // Pressed at once, before the search went into the address.
    await search(page).fill("no such coupon");
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect
      .poll(() => addressOf(page))
      .toBe("/coupons?status=active.scheduled&sort=-discount_high");
    await search(page).fill("no such coupon");
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(search(page)).toHaveValue("");
    await expect
      .poll(() => addressOf(page))
      .toBe("/coupons?sort=-discount_high");
  });
});

/** Coupons reached from Team; `choose` makes its choices from menus. */
async function oneBackLeavesCoupons(
  page: Page,
  open: () => Promise<void>,
  choose: () => Promise<void>,
) {
  await page.goto("/team");
  await expect(page).toHaveURL(/\/team/u);
  const before = addressOf(page);
  await open();
  await expect(search(page)).toBeVisible({ timeout: 60_000 });
  await choose();
  const left = "/coupons?status=active&sort=oldest";
  await expect.poll(() => addressOf(page)).toBe(left);
  await page.goBack();
  await expect.poll(() => addressOf(page)).toBe(before);
  await page.goForward();
  await expect.poll(() => addressOf(page)).toBe(left);
  await expect(search(page)).toBeVisible();
}

/** Status "Active", then the order "Oldest", each from its own menu. */
async function chooseTwice(page: Page, beneath: number) {
  const done = page.getByRole("button", { name: "Done" });
  for (const [name, choice] of [
    [/^Status filter/u, "Active"],
    [/^Sort by/u, "Oldest"],
  ] as const) {
    await page.getByRole("button", { name }).click();
    await page.getByText(choice, { exact: true }).last().click();
    await done.last().click();
    await expect(done).toHaveCount(beneath);
  }
}

test("one Back leaves Coupons after a status and an order from their menus", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await twoCoupons(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await oneBackLeavesCoupons(
    page,
    () =>
      page.getByRole("link", { name: "Coupons", exact: true }).first().click(),
    () => chooseTwice(page, 0),
  );
});

test("an unknown filter in an address is left out, and a comma is read", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1900, height: 1000 });
  await page.goto("/coupons?status=active,nonsense,draft&xs=1&sort=-nonsense");
  await expect(
    page.getByRole("button", { name: "Status filter: Except 2 statuses" }),
  ).toBeVisible({ timeout: 60_000 });
  const newest = page.getByRole("button", { name: "Sort by: Newest" });
  await expect(newest).toBeVisible();
  // A line break in it, too.
  await page.goto("/coupons?sort=foo%0Abar");
  await expect(newest).toBeVisible({ timeout: 60_000 });
});

test("the next account in the tab does not get the last one's coupons search", async ({
  page,
  academy,
}) => {
  const next = await academy.createLearner("nextstaff");
  await academy.signInAsAdmin();
  const role = await page.request.post(`${API}/team/roles`, {
    data: { name: `Role of ${next.username}`, permissions: ["coupon.read"] },
  });
  expect(role.ok(), await role.text()).toBe(true);
  const given = await page.request.put(
    `${API}/team/members/${next.userId}/roles`,
    { data: { roleIds: [(await role.json()).data.id] } },
  );
  expect(given.ok(), await given.text()).toBe(true);
  await page.goto("/coupons?q=private");
  await expect(search(page)).toHaveValue("private", { timeout: 60_000 });
  const menu = (name: string) =>
    page.getByRole("link", { name, exact: true }).first();
  await menu("Team").click();
  await expect(menu("Coupons")).toHaveAttribute("href", "/coupons?q=private");

  const open = async () => {
    await page.evaluate(
      (id) => localStorage.setItem(`veolms-role-${id}`, "creator"),
      next.userId,
    );
    await page.goto("/courses");
    await expect(menu("Coupons")).toHaveAttribute("href", "/coupons", {
      timeout: 60_000,
    });
    await menu("Coupons").click();
    await expect(search(page)).toHaveValue("");
  };

  await test.step("when the session simply becomes another one", async () => {
    await academy.signInAs(next);
    await open();
  });

  await test.step("after a sign-out nothing is left of it", async () => {
    await page.goto("/logout");
    await expect
      .poll(() => page.evaluate(() => JSON.stringify({ ...sessionStorage })))
      .not.toContain("veolms-section-return:");
  });
});

const go = async (page: Page, name: string) => {
  const bar = page.getByRole("navigation", { name: /mobile navigation/u });
  await expect(bar).toBeVisible({ timeout: 60_000 });
  const inBar = bar.getByRole("link", { name, exact: true });
  if (await inBar.count()) return inBar.click();
  await page.getByRole("button", { name: /^You/u }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
};

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the phone's menu comes back to the search and filters", async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    const { word, id } = await twoCoupons(page);
    await page.goto(`/coupons/${id}?q=${word}&type=percentage&sort=oldest`);
    await expect(codeField(page)).toHaveValue(`${word}B`, { timeout: 60_000 });
    await page.getByRole("button", { name: "Close panel" }).click();
    await expect(codeField(page)).toBeHidden();
    await test.step("a choice closed with the phone's Back counts", async () => {
      await page.getByRole("button", { name: "Filters, 2 in use" }).click();
      await page.getByRole("button", { name: /^Status filter/u }).click();
      await page.getByText("Active", { exact: true }).last().click();
      await page.goBack();
      await expect(page.getByText("3 of 3 in use")).toBeVisible();
      // The menu on top is gone, the window under it stays.
      await expect(page.getByRole("button", { name: "Done" })).toHaveCount(1);
      await page.getByRole("button", { name: "Done" }).click();
      await expect(
        page.getByRole("button", { name: "Filters, 3 in use" }),
      ).toBeVisible();
      await expect.poll(() => addressOf(page)).toContain("status=active");
    });
    await go(page, "Orders");
    await expect(page).toHaveURL(/\/orders/u);
    await go(page, "Coupons");
    await expect(search(page)).toHaveValue(word);
    await expect(
      page.getByRole("button", { name: "Filters, 3 in use" }),
    ).toBeVisible();
    expect(addressOf(page)).toBe(
      `/coupons?q=${word}&type=percentage&sort=oldest&status=active`,
    );
  });

  test("one Back leaves Coupons after choices in the filter window", async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    await twoCoupons(page);
    await oneBackLeavesCoupons(
      page,
      () => go(page, "Coupons"),
      async () => {
        await page
          .getByRole("button", { name: "Filters", exact: true })
          .click();
        await chooseTwice(page, 1);
        await page.getByRole("button", { name: "Done" }).click();
        await expect(page.getByRole("button", { name: "Done" })).toBeHidden();
      },
    );
  });
});
