/**
 * Coupons when the server is slow or out of reach: the row's switch shows
 * what was pressed and two presses end where they began, and a form never says
 * typing is lost while it is in fact still being sent.
 */
import type { Page } from "@playwright/test";

import { PORTS, WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;
const DAY = 24 * 60 * 60 * 1000;
const UNREACHABLE = "Check your connection and try again.";
const newCode = (word: string) =>
  `${word}${Date.now().toString(36)}`.toUpperCase();

const exists = async (page: Page, code: string) => {
  const response = await page.request.get(`${API}/coupons?search=${code}`);
  return ((await response.json()).data.items as { code: string }[]).some(
    (coupon) => coupon.code === code,
  );
};

test("two presses on a row's switch end where they began, and offline says so", async ({
  page,
  context,
  academy,
}) => {
  await academy.signInAsAdmin();
  const code = newCode("SW");
  const created = await page.request.post(`${API}/coupons`, {
    headers: { origin: WEB_URL },
    data: {
      code,
      discountType: "percentage",
      discountValue: 20,
      startsAt: new Date(Date.now() - DAY).toISOString(),
      expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { id } = (await created.json()).data as { id: string };
  const isActive = async () =>
    (await (await page.request.get(`${API}/coupons/${id}`)).json()).data
      .isActive as boolean;
  const sent: boolean[] = [];
  await page.route(`**/v1/coupons/${id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    sent.push(route.request().postDataJSON().isActive);
    await new Promise((done) => setTimeout(done, 1_500));
    await route.fallback();
  });
  await page.goto("/coupons");
  const flip = page.getByRole("switch", { name: `${code} active` });
  await expect(flip).toBeChecked({ timeout: 60_000 });

  await test.step("pressed twice while the answer is slow", async () => {
    await flip.click();
    await expect(flip).not.toBeChecked({ timeout: 1_000 });
    await expect(flip).toHaveAttribute("aria-busy", "true");
    await flip.click();
    await expect(flip).toBeChecked({ timeout: 1_000 });
    await expect(flip).not.toHaveAttribute("aria-busy", "true", {
      timeout: 15_000,
    });
    await expect(flip).toBeChecked();
    expect(sent).toEqual([false, true]);
    expect(await isActive()).toBe(true);
  });

  await test.step("pressed with the net off", async () => {
    await context.setOffline(true);
    await flip.click();
    await expect(page.getByText(UNREACHABLE)).toBeVisible();
    await expect(flip).toBeChecked();
    await context.setOffline(false);
    // Nothing waits to be sent once the net is back.
    await page.waitForTimeout(3_000);
    expect(await isActive()).toBe(true);
  });
});

test("a coupon whose save hangs does not hold up another one's switch", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const word = newCode("TWO");
  const ids: string[] = [];
  for (const code of [`${word}A`, `${word}B`]) {
    const created = await page.request.post(`${API}/coupons`, {
      headers: { origin: WEB_URL },
      data: {
        code,
        discountType: "percentage",
        discountValue: 20,
        startsAt: new Date(Date.now() - DAY).toISOString(),
        expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
      },
    });
    expect(created.ok(), await created.text()).toBe(true);
    ids.push((await created.json()).data.id);
  }
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  await page.route(`**/v1/coupons/${ids[0]}`, async (route) => {
    if (route.request().method() === "PATCH") await held;
    await route.fallback();
  });
  await page.goto(`/coupons?q=${word}`);
  const flip = (letter: string) =>
    page.getByRole("switch", { name: `${word}${letter} active` });
  await flip("A").click({ timeout: 60_000 });
  await flip("B").click();
  const isActive = async (id: string) =>
    (await (await page.request.get(`${API}/coupons/${id}`)).json()).data
      .isActive as boolean;
  await expect.poll(() => isActive(ids[1]!)).toBe(false);
  expect(await isActive(ids[0]!)).toBe(true);
  answer();
  await expect.poll(() => isActive(ids[0]!)).toBe(false);
  await expect(flip("A")).not.toBeChecked();
  await expect(flip("B")).not.toBeChecked();
});

test("a coupon created with the net off is refused, not sent after leaving", async ({
  page,
  context,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/coupons");
  await page
    .getByRole("button", { name: "Create coupon" })
    .first()
    .click({ timeout: 60_000 });
  const code = newCode("OFF");
  const field = page.getByRole("textbox", { name: /Coupon Code/u });
  await field.fill(code);

  await context.setOffline(true);
  await field.press("Enter");
  await expect(page.getByText(UNREACHABLE)).toBeVisible();
  await page.getByRole("button", { name: "Close panel" }).click();
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await context.setOffline(false);
  await page.waitForTimeout(3_000);
  expect(await exists(page, code)).toBe(false);
});

for (const typed of [true, false])
  test(`leaving during a save of ${typed ? "a typed" : "the suggested"} code does not promise that it is lost`, async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    await page.route("**/v1/coupons", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await new Promise((done) => setTimeout(done, 4_000));
      await route.fallback();
    });
    await page.goto("/coupons");
    await page
      .getByRole("button", { name: "Create coupon" })
      .first()
      .click({ timeout: 60_000 });
    const field = page.getByRole("textbox", { name: /Coupon Code/u });
    if (typed) await field.fill(newCode("SLOW"));
    await expect(field).not.toHaveValue("");
    const code = await field.inputValue();
    await field.press("Enter");
    await page.getByRole("button", { name: "Close panel" }).click();
    await expect(page.getByText(/still being saved/u)).toBeVisible();
    await expect(page.getByText(/they are lost/u)).toHaveCount(0);
    await page.getByRole("button", { name: "Leave", exact: true }).click();
    await expect.poll(() => exists(page, code), { timeout: 15_000 }).toBe(true);
  });
