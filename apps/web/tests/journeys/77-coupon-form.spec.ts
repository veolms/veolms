/**
 * Typing in the coupon panel on the Coupons page: what is typed survives the
 * window changing size, a slow save leaves the coupon opened meanwhile alone,
 * a decimal is refused, not read as a bigger number, an error names the course
 * it is about, and Next goes on past the coupons loaded so far.
 */
import type { Page } from "@playwright/test";

import { PORTS, WEB_URL } from "./support/ports";
import { shortId } from "../../src/components/addressIds";
import { expect, test } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;
const DAY = 24 * 60 * 60 * 1000;
let made = 0;

/** A 20% coupon that is on for a month, made through the API. */
async function createCoupon(page: Page, more: object = {}) {
  made += 1;
  const code = `T${Date.now().toString(36)}${made}`.toUpperCase();
  const response = await page.request.post(`${API}/coupons`, {
    headers: { origin: WEB_URL },
    data: {
      code,
      discountType: "percentage",
      discountValue: 20,
      startsAt: new Date(Date.now() - DAY).toISOString(),
      expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
      ...more,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const { data } = (await response.json()) as { data: { id: string } };
  return { id: data.id, code };
}

const discount = (page: Page) =>
  page.getByRole("spinbutton", { name: /Discount Value/u });
const codeField = (page: Page) =>
  page.getByRole("textbox", { name: /Coupon Code/u });
const openRow = (page: Page, code: string) =>
  page.getByRole("button", { name: code, exact: true }).click();

test("turning the phone or resizing the window keeps what was typed", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, code } = await createCoupon(page);

  await test.step("a new coupon", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/coupons");
    await page
      .getByRole("button", { name: "Create coupon" })
      .first()
      .click({ timeout: 60_000 });
    await codeField(page).fill("TURNED");
    await discount(page).fill("35");
    for (const width of [844, 1100, 1440, 390]) {
      await page.setViewportSize({ width, height: 844 });
      // Beside the list the panel has no Back step of its own; the one it had
      // over the page goes a moment later. Nobody resizes twice in between.
      if (width >= 1280)
        await page.waitForFunction(
          () =>
            !("__veolmsOverlayHistoryEntry" in (window.history.state ?? {})),
        );
      await expect(codeField(page)).toHaveValue("TURNED");
      await expect(discount(page)).toHaveValue("35");
    }
  });

  await test.step("it still counts as not saved, and Leave throws it away", async () => {
    await page.getByRole("button", { name: "Cancel" }).click();
    const question = page.getByRole("dialog", {
      name: "Leave without saving?",
    });
    await question.getByRole("button", { name: "Leave" }).click();
    await expect(page).toHaveURL(/\/coupons$/u);
    // The sheet is gone: its own button has the same name as the page's.
    await expect(codeField(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Create coupon" }).first().click();
    await expect(discount(page)).toHaveValue("20");
    await expect(codeField(page)).not.toHaveValue("TURNED");
  });

  await test.step("a coupon that exists, saved after the turn", async () => {
    await page.goto(`/coupons/${id}`);
    await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
    await discount(page).fill("45");
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(discount(page)).toHaveValue("45");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/coupons$/u);
    const saved = await page.request.get(`${API}/coupons/${id}`);
    expect((await saved.json()).data.discountValue).toBe(45);
  });
});

test("a slow save leaves the coupon opened meanwhile open", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const first = await createCoupon(page);
  const second = await createCoupon(page);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`**/v1/coupons/${first.id}`, async (route) => {
    if (route.request().method() === "PATCH") await held;
    await route.continue();
  });

  await page.goto(`/coupons/${first.id}`);
  await expect(codeField(page)).toHaveValue(first.code, { timeout: 60_000 });
  await discount(page).fill("30");
  await page.getByRole("button", { name: "Save changes" }).click();
  await openRow(page, second.code);
  await page
    .getByRole("dialog", { name: "Leave without saving?" })
    .getByRole("button", { name: "Leave" })
    .click();
  await expect(codeField(page)).toHaveValue(second.code);

  answer();
  await expect(page.getByText(`${first.code} saved`)).toBeVisible();
  // Closing it was the very next thing the page did.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(
    new RegExp(`/coupons/${shortId(second.id)}$`, "u"),
  );
  await expect(codeField(page)).toHaveValue(second.code);
});

test("turning the phone during a save still closes the coupon once it is saved", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, code } = await createCoupon(page);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  let saves = 0;
  await page.route(`**/v1/coupons/${id}`, async (route) => {
    if (route.request().method() === "PATCH") {
      saves += 1;
      await held;
    }
    await route.continue();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
  await discount(page).fill("30");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(discount(page)).toHaveValue("30");
  // Pressed again meanwhile: it is not sent twice.
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeDisabled();
  answer();
  await expect(page).toHaveURL(/\/coupons$/u);
  await expect(discount(page)).toBeHidden();
  expect(saves).toBe(1);
});

test("nothing can be typed during a save, and typing works again when it fails", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, code } = await createCoupon(page);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`**/v1/coupons/${id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await held;
    return route.abort();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
  const field = page.getByLabel(/Discount Value/u);
  const pressAndType = async (key: string) => {
    const box = (await field.boundingBox())!;
    await page.mouse.click(box.x + box.width / 3, box.y + box.height / 2);
    await page.keyboard.press("End");
    await page.keyboard.type(key);
  };
  await field.fill("3");
  await page.getByRole("button", { name: "Save changes" }).click();
  await pressAndType("5");
  await expect(field).toHaveValue("3");

  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(field).toHaveValue("3");
  // The panel has slid in.
  await page.getByRole("button", { name: "Cancel" }).click({ trial: true });
  await pressAndType("5");
  await expect(field).toHaveValue("3");

  answer();
  await expect(page.getByRole("alert")).toBeVisible();
  await pressAndType("5");
  await expect(field).toHaveValue("35");
});

test("a calendar or menu left open closes when a save starts", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, code } = await createCoupon(page);
  let answer = () => {};
  let held = Promise.resolve();
  await page.route(`**/v1/coupons/${id}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await held;
    return route.abort();
  });
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
  await discount(page).fill("30");
  await page.getByRole("button", { name: /More options/u }).click();
  const save = page.getByRole("button", { name: "Save changes" });
  const expires = page.getByRole("button", { name: /^Expires/u });
  const before = await expires.textContent();

  for (const [field, popup] of [
    [expires, page.getByRole("dialog", { name: "Expires" })],
    [
      page.getByRole("button", { name: /^Starts at/u }),
      page.getByRole("dialog", { name: "Starts at" }),
    ],
    [
      page.locator("#coupon-discount-type"),
      page.getByRole("listbox", { name: "Discount type" }),
    ],
  ] as const) {
    // Scrolling to the field closes its menu again; a person is slower.
    await field.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await field.focus();
    await page.keyboard.press("Enter");
    await expect(popup).toBeVisible();
    held = new Promise<void>((resolve) => (answer = resolve));
    // On to Save with the keyboard, which leaves a calendar open.
    await save.focus();
    await page.keyboard.press("Enter");
    await expect(save).toBeDisabled();
    await expect(popup).toBeHidden();
    answer();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(save).toBeEnabled();
  }
  await expect(expires).toHaveText(before!);
  await expect(discount(page)).toHaveValue("30");
});

test("a coupon opened again during its own save stays locked until it is saved", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, code } = await createCoupon(page);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`**/v1/coupons/${id}`, async (route) => {
    if (route.request().method() === "PATCH") await held;
    await route.continue();
  });
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
  await discount(page).fill("30");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page
    .getByRole("dialog", { name: "Leave without saving?" })
    .getByRole("button", { name: "Leave" })
    .click();
  await expect(page).toHaveURL(/\/coupons$/u);

  await openRow(page, code);
  await expect(page.locator("#coupon-discount-value")).toHaveValue("30");
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeDisabled();
  answer();
  await expect(page).toHaveURL(/\/coupons$/u);
  await openRow(page, code);
  await expect(discount(page)).toHaveValue("30");
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeEnabled();
});

test("a coupon pressed again in the moment it closes after its save can be used", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, code } = await createCoupon(page);
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
  await discount(page).fill("30");
  const row = page.getByRole("button", { name: code, exact: true });
  // Pressed as soon as the address is the list's, before the page is drawn.
  await row.evaluate((element: HTMLElement) => {
    const replace = history.replaceState.bind(history);
    let pressed = false;
    history.replaceState = (...change) => {
      replace(...change);
      if (pressed || location.pathname !== "/coupons") return;
      pressed = true;
      queueMicrotask(() => element.click());
    };
  });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(`${code} saved`)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/coupons/${shortId(id)}$`, "u"));
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeEnabled();
  await expect(discount(page)).toHaveValue("30");
  // What is typed now is asked about again.
  // The message about the save lies over Cancel, so the cross at the top.
  await discount(page).fill("40");
  await page.getByRole("button", { name: "Close panel" }).click();
  await expect(
    page.getByRole("dialog", { name: "Leave without saving?" }),
  ).toBeVisible();
});

test("saving keeps a bundle's discount that changed while the coupon was open", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const course = await academy.createCourse();
  const headers = { origin: WEB_URL };
  const bundle = await page.request.post(`${API}/bundles`, {
    headers,
    data: {
      slug: `pack-${Date.now().toString(36)}`,
      title: "Pack",
      status: "published",
      price: 1000,
      courseIds: [course.id],
    },
  });
  expect(bundle.ok(), await bundle.text()).toBe(true);
  const bundleId = ((await bundle.json()) as { data: { id: string } }).data.id;
  const rule = (discountValue: number) => ({
    targetType: "bundle",
    targetId: bundleId,
    discountType: "fixed",
    discountValue,
    maxDiscountAmount: null,
  });
  const { id, code } = await createCoupon(page, { discountRules: [rule(100)] });
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
  await discount(page).fill("30");

  // Changed elsewhere; the coupon is read again after its switch is used.
  const changed = await page.request.patch(`${API}/coupons/${id}`, {
    headers,
    data: { discountRules: [rule(300)] },
  });
  expect(changed.ok(), await changed.text()).toBe(true);
  const readAgain = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/v1/coupons/${id}`) &&
      response.request().method() === "GET",
  );
  await page.getByRole("switch", { name: `${code} active` }).click();
  await readAgain;
  await expect(discount(page)).toHaveValue("30");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/coupons$/u);
  const saved = await page.request.get(`${API}/coupons/${id}`);
  const { data } = await saved.json();
  expect(data.discountValue).toBe(30);
  expect(data.discountRules[0].discountValue).toBe(300);
});

test("changing a course's own discount keeps the most it may take off", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const course = await academy.createCourse();
  const { id, code } = await createCoupon(page, {
    discountRules: [
      {
        targetType: "course",
        targetId: course.id,
        discountType: "percentage",
        discountValue: 40,
        maxDiscountAmount: 500,
      },
    ],
  });
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
  await page.getByRole("button", { name: /More options/u }).click();
  const rate = page.getByRole("spinbutton", { name: /^Discount for /u });
  await rate.fill("45");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/coupons$/u);
  const saved = await page.request.get(`${API}/coupons/${id}`);
  expect((await saved.json()).data.discountRules).toMatchObject([
    { discountValue: 45, maxDiscountAmount: 500 },
  ]);
});

test("saving leaves what somebody else changed meanwhile", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, code } = await createCoupon(page);
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
  await discount(page).fill("30");

  const changed = await page.request.patch(`${API}/coupons/${id}`, {
    headers: { origin: WEB_URL },
    data: { perUserLimit: 5, globalUsageLimit: 70 },
  });
  expect(changed.ok(), await changed.text()).toBe(true);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/coupons$/u);
  const saved = await page.request.get(`${API}/coupons/${id}`);
  expect((await saved.json()).data).toMatchObject({
    discountValue: 30,
    perUserLimit: 5,
    globalUsageLimit: 70,
  });
});

test("a discount with a decimal point is never saved as a bigger number", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { id, code } = await createCoupon(page);
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });

  await discount(page).fill("");
  await discount(page).pressSequentially("12.5");
  await expect(discount(page)).toHaveValue("12.5");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toContainText("whole numbers");

  // Over the most a discount can be, it is not cut to a whole one either.
  await discount(page).fill("100.5");
  await expect(discount(page)).toHaveValue("100.5");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toContainText("cannot exceed 100%");

  await discount(page).fill("12");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/coupons$/u);
  const saved = await page.request.get(`${API}/coupons/${id}`);
  expect((await saved.json()).data.discountValue).toBe(12);
});

test("a course with its own discount outside the coupon's courses is named", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const inside = await academy.createCourse();
  const outside = await academy.createCourse();
  const { id, code } = await createCoupon(page, {
    discountRules: [
      {
        targetType: "course",
        targetId: outside.id,
        discountType: "percentage",
        discountValue: 40,
        maxDiscountAmount: null,
      },
    ],
  });
  await page.goto(`/coupons/${id}`);
  await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
  await page.getByRole("button", { name: /^Search courses/u }).click();
  await page.getByRole("option", { name: inside.title }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("alert")).toContainText(outside.title);
});

test("Next goes on past the coupons loaded so far", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const coupons = [];
  for (let index = 0; index < 11; index += 1)
    coupons.push(await createCoupon(page));
  // Newest first, ten at a time: the tenth is the second one made.
  await page.setViewportSize({ width: 1440, height: 500 });
  await page.goto(`/coupons/${coupons[1]!.id}`);
  await expect(codeField(page)).toHaveValue(coupons[1]!.code, {
    timeout: 60_000,
  });
  await page.getByRole("button", { name: /Next/u }).click();
  await expect(codeField(page)).toHaveValue(coupons[0]!.code);
});

test("the kind of discount is chosen on a phone without the Popover API", async ({
  page,
  academy,
}) => {
  // Safari 16 has no popovers.
  await page.addInitScript(() => {
    for (const name of ["popover", "showPopover", "hidePopover"])
      Reflect.deleteProperty(HTMLElement.prototype, name);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await academy.signInAsAdmin();
  await page.goto("/coupons");
  await page
    .getByRole("button", { name: "Create coupon" })
    .first()
    .click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Discount type" }).click();
  const list = page.getByRole("listbox", { name: "Discount type" });
  await expect(list).toBeVisible();
  await list.getByRole("option", { name: /Fixed/u }).click();
  await expect(list).toHaveCount(0);
  await expect(discount(page)).toHaveAttribute("placeholder", "500");
});

test("a new coupon starts with the cursor in its code, and closing gives the keyboard back", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/coupons");
  const create = page.getByRole("button", { name: "Create coupon" }).first();
  await create.click({ timeout: 60_000 });
  await expect(codeField(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(codeField(page)).toHaveCount(0);
  await expect(create).toBeFocused();
});

test("a missing or used code brings the cursor back to its field", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { code } = await createCoupon(page);
  await page.goto("/coupons/create");
  const create = page.getByRole("button", { name: "Create coupon" }).last();
  for (const [typed, message] of [
    ["", "Type a code first"],
    [code, "This code is already used"],
  ] as const) {
    await codeField(page).fill(typed, { timeout: 60_000 });
    await discount(page).focus();
    await create.click();
    await expect(page.getByRole("alert")).toContainText(message);
    await expect(codeField(page)).toBeFocused();
    // Another code: what was wrong with the last one goes.
    await codeField(page).pressSequentially("X");
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});
