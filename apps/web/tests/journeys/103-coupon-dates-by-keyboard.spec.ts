/**
 * A coupon's dates without a mouse: the calendar takes the focus, the arrow
 * keys choose a day, Escape gives the focus back, and the date can be cleared.
 */
import { expect, test } from "./support/test";

test("a coupon's expiry day is chosen and cleared with the keyboard alone", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/coupons");
  await page
    .getByRole("button", { name: "Create coupon" })
    .first()
    .click({ timeout: 60_000 });
  const field = page.getByRole("button", { name: /^Expir[a-z ]*:/u });
  const before = await field.getAttribute("aria-label");
  await field.focus();
  await page.keyboard.press("Enter");

  const calendar = page.getByRole("dialog", { name: /^Expir/u });
  const focused = calendar.locator(":focus");
  await expect(focused).toHaveAccessibleName(/^\d{1,2} [A-Z][a-z]+ \d{4}$/u);
  const start = new Date((await focused.getAttribute("data-day"))!);
  // A week on, then a day on; the panel does not step to another coupon.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  start.setUTCDate(start.getUTCDate() + 8);
  await expect(focused).toHaveAttribute(
    "data-day",
    start.toISOString().slice(0, 10),
  );
  // The field shortens the month: "9 Mar 2027, 23:59".
  const day = (await focused.getAttribute("aria-label"))!;
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(calendar).toBeHidden();
  await expect(field).toBeFocused();
  await expect(field).not.toHaveAttribute("aria-label", before!);
  await expect(field).toHaveAttribute(
    "aria-label",
    new RegExp(`: ${day.replace(/([A-Z][a-z]{2})[a-z]*/u, "$1[a-z]*")},`, "u"),
  );
  await expect(page).toHaveURL(/\/coupons\/create/u);

  await page.keyboard.press("Tab");
  const clear = page.getByRole("button", { name: "Clear date and time" });
  await expect(clear.first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field).toHaveAttribute("aria-label", /: dd\/mm\/yyyy --:--$/u);
  await expect(field).toBeFocused();
});

test("the search box's clear button gives the keyboard back to the box", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/coupons?q=nothing");
  const search = page.getByRole("textbox", { name: "Search coupons" });
  await expect(search).toHaveValue("nothing", { timeout: 60_000 });
  await search.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
});
