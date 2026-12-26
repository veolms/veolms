/**
 * "Copy short link" on Coupons: the link opens the same search, filters and
 * open coupon for another admin, after signing in for someone signed out, and
 * not at all for someone without the permission or who lost it.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { WEB_URL } from "./support/ports";
import { expect, openSecondBrowser, test } from "./support/test";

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
const shortLink = new RegExp(`^${WEB_URL}/s/[a-z0-9]{5}$`, "u");

/** Presses the button within `place` and gives what the clipboard then holds. */
async function copyFrom(page: Page, place: "page heading" | "Coupon details") {
  const within =
    place === "page heading"
      ? page.locator("header", {
          has: page.getByRole("heading", { name: "Coupons", exact: true }),
        })
      : page.getByRole("complementary", { name: place });
  await within.getByRole("button", { name: "Copy short link" }).click();
  await expect(
    within.getByRole("button", { name: "Short link copied" }),
  ).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(shortLink);
  // Back to its icon, ready for the next press.
  await expect(
    within.getByRole("button", { name: "Copy short link" }),
  ).toBeVisible();
  return link;
}

test("a short link opens the same coupons list and coupon for another admin, and Back skips it", async ({
  browser,
  context,
  page,
  academy,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: WEB_URL,
  });
  await academy.signInAsAdmin();
  const word = `S${Date.now().toString(36)}`.toUpperCase();
  await createCoupon(page, `${word}A`);
  await createCoupon(page, `${word}B`);
  await page.goto("/coupons");
  await expect(row(page, `${word}B`)).toBeVisible({ timeout: 60_000 });
  await search(page).pressSequentially(word, { delay: 40 });
  // The word reaches the address after a pause; a filter before it would swap the order.
  await expect.poll(() => addressOf(page)).toBe(`/coupons?q=${word}`);
  await page.getByRole("button", { name: /^Status filter/u }).click();
  await page.getByText("Active", { exact: true }).last().click();
  await page.getByRole("button", { name: "Done" }).click();
  const list = `/coupons?q=${word}&status=active`;
  await expect.poll(() => addressOf(page)).toBe(list);
  const listLink = await copyFrom(page, "page heading");

  await row(page, `${word}B`).click();
  await expect(codeField(page)).toHaveValue(`${word}B`);
  await expect.poll(() => addressOf(page)).toMatch(/^\/coupons\/[\w-]{22}\?/u);
  const open = addressOf(page);
  const couponLink = await copyFrom(page, "Coupon details");
  // Beside an open coupon the list's button still links the list.
  expect(await copyFrom(page, "page heading")).toBe(listLink);
  await test.step("words typed just before the press are in the coupon's link", async () => {
    const asked = page.waitForRequest(
      (request) =>
        request.method() === "POST" && request.url().endsWith("/short-links"),
    );
    // No wait between the two: the address has only the earlier word yet.
    await search(page).fill(`${word}B`);
    await copyFrom(page, "Coupon details");
    expect((await asked).postDataJSON()).toEqual({
      path: open.replace(`q=${word}&`, `q=${word}B&`),
    });
  });

  const other = await openSecondBrowser(browser, await academy.adminSession());
  await test.step("the list, and one Back goes where they were", async () => {
    await other.page.goto("/team");
    await expect(other.page).toHaveURL(/\/team/u);
    await other.page.goto(listLink);
    await expect(search(other.page)).toHaveValue(word, { timeout: 60_000 });
    await expect(row(other.page, `${word}A`)).toBeVisible();
    expect(addressOf(other.page)).toBe(list);
    await other.page.goBack();
    await expect(other.page).toHaveURL(/\/team/u);
  });
  await test.step("the open coupon", async () => {
    await other.page.goto(couponLink);
    await expect(codeField(other.page)).toHaveValue(`${word}B`, {
      timeout: 60_000,
    });
    expect(addressOf(other.page)).toBe(open);
  });
  await other.context.close();

  const learner = await academy.createLearner("shortlink");
  const theirs = await browser.newContext({ baseURL: WEB_URL });
  const visitor = await theirs.newPage();
  const giveRoles = async (roleIds: string[]) => {
    const given = await page.request.put(
      `${API}/team/members/${learner.userId}/roles`,
      { data: { roleIds } },
    );
    expect(given.ok(), await given.text()).toBe(true);
  };
  await test.step("signed out: sign in, then the page", async () => {
    const role = await page.request.post(`${API}/team/roles`, {
      data: {
        name: `Role of ${learner.username}`,
        permissions: ["coupon.read"],
      },
    });
    expect(role.ok(), await role.text()).toBe(true);
    await giveRoles([(await role.json()).data.id]);

    await visitor.goto(listLink);
    const signIn = visitor.getByRole("dialog");
    await signIn
      .getByRole("textbox", { name: "Email" })
      .fill(learner.email, { timeout: 60_000 });
    await signIn.getByRole("button", { name: "Continue with email" }).click();
    await expect(
      signIn.getByRole("heading", { name: "Check your email" }),
    ).toBeVisible();
    await visitor
      .getByRole("textbox", { name: "Verification code" })
      .fill(await academy.emailedCode(learner.email));
    await expect(search(visitor)).toHaveValue(word, { timeout: 60_000 });
    expect(addressOf(visitor)).toBe(list);
  });
  await test.step("the permission gone, the link in the same tab asks again", async () => {
    await giveRoles([]);
    const { pathname } = new URL(listLink);
    // Within the open app, as a press on a link does: no page load.
    await visitor.evaluate((path) => {
      window.history.pushState(null, "", path);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, pathname);
    await expect(
      visitor.getByRole("heading", { name: "Access denied" }),
    ).toBeVisible({ timeout: 60_000 });
    expect(addressOf(visitor)).toBe(pathname);
  });
  await theirs.close();

  await test.step("without the permission: no access, and no address", async () => {
    await academy.signInAs(await academy.createLearner("noaccess"));
    await page.goto(listLink);
    await expect(
      page.getByRole("heading", { name: "Access denied" }),
    ).toBeVisible({ timeout: 60_000 });
    expect(addressOf(page)).toBe(new URL(listLink).pathname);
    await page.goto("/s/zzzz0");
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
    ).toBeVisible({ timeout: 60_000 });
  });
});
