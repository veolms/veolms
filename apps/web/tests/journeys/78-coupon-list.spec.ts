/**
 * The Coupons list with the keyboard, a finger and the clock: a press beside
 * an open menu, a swipe that is broken off, where the keyboard is after a
 * coupon closes, and a coupon that starts while the list waits for it.
 */
import type { Page } from "@playwright/test";

import { PORTS, WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;
const DAY = 24 * 60 * 60 * 1000;
let made = 0;

async function createCoupon(page: Page, startsAt = Date.now() - DAY) {
  made += 1;
  const code = `L${Date.now().toString(36)}${made}`.toUpperCase();
  const response = await page.request.post(`${API}/coupons`, {
    headers: { origin: WEB_URL },
    data: {
      code,
      discountType: "percentage",
      discountValue: 20,
      startsAt: new Date(startsAt).toISOString(),
      expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const { data } = (await response.json()) as { data: { id: string } };
  return { id: data.id, code };
}

const row = (page: Page, code: string) =>
  page.getByRole("button", { name: code, exact: true });
const codeField = (page: Page) =>
  page.getByRole("textbox", { name: /Coupon Code/u });

test("with a filter menu open, a row only closes it, but the row's switch works", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await createCoupon(page);
  const { id, code } = await createCoupon(page);
  await page.goto("/coupons");
  await expect(row(page, code)).toBeVisible({ timeout: 60_000 });
  const filter = page.getByRole("button", { name: /status/iu }).first();
  const menu = page.getByRole("button", { name: "Done" });

  await test.step("a press on the row closes the menu and opens nothing", async () => {
    await filter.click();
    await expect(menu).toBeVisible();
    const box = (await row(page, code).boundingBox())!;
    await page.mouse.click(box.x + 5, box.y + 5);
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL(/\/coupons$/u);
  });

  await test.step("the switch in the row does its work", async () => {
    await filter.click();
    await expect(menu).toBeVisible();
    await page.getByRole("switch", { name: `${code} active` }).click();
    await expect(page.getByText(`${code} is now inactive.`)).toBeVisible();
    const saved = await page.request.get(`${API}/coupons/${id}`);
    expect((await saved.json()).data.isActive).toBe(false);
  });
});

test.describe("on a tablet", () => {
  test.use({ viewport: { width: 900, height: 900 }, hasTouch: true });

  test("after a finger beside a menu scrolled the page, Enter opens the row", async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    const { code } = await createCoupon(page);
    await page.goto("/coupons");
    await expect(row(page, code)).toBeVisible({ timeout: 60_000 });
    const menu = page.getByRole("button", { name: "Done" });
    await page
      .getByRole("button", { name: /status/iu })
      .first()
      .click();
    await expect(menu).toBeVisible();
    const box = (await row(page, code).boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", up?: number) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          up === undefined ? [] : [{ x: box.x + 5, y: box.y + 5 - up }],
      });
    await send("touchStart", 0);
    for (const up of [15, 40, 70, 100]) await send("touchMove", up);
    await send("touchEnd");
    await expect(menu).toBeHidden();
    await row(page, code).focus();
    await page.keyboard.press("Enter");
    await expect(codeField(page)).toHaveValue(code);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("a swipe that is broken off does not go to another coupon", async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    const older = await createCoupon(page);
    const { id, code } = await createCoupon(page);
    await page.goto(`/coupons/${id}`);
    await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
    await expect(
      page.getByRole("button", { name: "Next coupon" }),
    ).toBeEnabled();
    const label = page.getByText("Discount Type");
    // The sheet has slid in.
    await label.click({ trial: true });
    const start = (await label.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const y = start.y + 4;
    const at = (x: number, id = 0) => ({ x, y, id });
    const swipe = async () => {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [at(300)],
      });
      for (const x of [270, 230, 190, 150])
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [at(x)],
        });
    };

    await test.step("by the phone itself, such as a call coming in", async () => {
      await swipe();
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchCancel",
        touchPoints: [],
      });
      await expect
        .poll(async () => (await label.boundingBox())!.x)
        .toBe(start.x);
      // Another coupon would have come in by now.
      await page.waitForTimeout(1000);
      await expect(page).toHaveURL(new RegExp(`/coupons/${id}$`, "u"));
    });

    await test.step("by a second finger", async () => {
      await swipe();
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [at(150), at(250, 1)],
      });
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await expect
        .poll(async () => (await label.boundingBox())!.x)
        .toBe(start.x);
      await expect(codeField(page)).toHaveValue(code);
    });

    await test.step("a whole swipe does", async () => {
      await swipe();
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await expect(codeField(page)).toHaveValue(older.code);
    });
  });

  test("closing a coupon puts the keyboard back on its row", async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    const { code } = await createCoupon(page);
    await page.goto("/coupons");
    await expect(row(page, code)).toBeVisible({ timeout: 60_000 });
    await row(page, code).focus();
    await page.keyboard.press("Enter");
    await expect(codeField(page)).toHaveValue(code);
    await page.getByRole("button", { name: "Close panel" }).click();
    await expect(codeField(page)).toBeHidden();
    await expect(row(page, code)).toBeFocused();
  });
});

test("Tab in a calendar over the coupon stays in the calendar", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, code } = await createCoupon(page);
  // A tablet: the coupon lies over the page.
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
  await page
    .getByRole("button", { name: /^Expires/u })
    .first()
    .click();
  const now = page.getByRole("button", { name: /^(Now|Today|Done)$/u }).last();
  await now.focus();
  const calendar = page.getByRole("dialog").filter({ has: now }).last();
  const inCalendar = () =>
    calendar.evaluate((element) => element.contains(document.activeElement));
  for (let press = 0; press < 4; press += 1) {
    await page.keyboard.press("Tab");
    expect(await inCalendar()).toBe(true);
  }
});

test("a coupon that starts while the list shows only active ones comes in by itself", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.clock.install();
  const startsAt = Date.now() + 25_000;
  const { code } = await createCoupon(page, startsAt);
  await page.goto("/coupons");
  await expect(row(page, code)).toBeVisible({ timeout: 60_000 });
  await page
    .getByRole("button", { name: /status/iu })
    .first()
    .click();
  await page.getByText("Active", { exact: true }).last().click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(row(page, code)).toBeHidden();

  // The server's clock is the real one; the page's minute is hurried on.
  await page.waitForTimeout(Math.max(0, startsAt - Date.now()) + 500);
  await page.clock.runFor(61_000);
  await expect(row(page, code)).toBeVisible();
});

test("a search, chosen filters and an open filter menu survive the list becoming narrow or wide", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { code } = await createCoupon(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/coupons");
  await expect(row(page, code)).toBeVisible({ timeout: 60_000 });
  const search = page.getByRole("textbox", { name: "Search coupons" });
  const status = page.getByRole("button", { name: /^Status filter/u });
  const allFilters = page.getByRole("button", { name: /^Filters/u });
  await search.fill(code);
  await status.click();
  await page.getByText("Active", { exact: true }).last().click();

  await test.step("a tick not applied yet is still there in a narrow window", async () => {
    await page.setViewportSize({ width: 820, height: 900 });
    await page.getByRole("button", { name: "Done" }).click();
    await expect(allFilters).toHaveAccessibleName("Filters, 1 in use");
    await expect(search).toHaveValue(code);
  });

  await test.step("the open filter window stays open in a wide one", async () => {
    await allFilters.click();
    await expect(page.getByText("1 of 3 in use")).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByText("1 of 3 in use")).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(status).toHaveAccessibleName("Status filter: Active");
    await expect(search).toHaveValue(code);
    await expect(row(page, code)).toBeVisible();
  });
});
