/** An item opening beside its list does not take the keyboard from the search. */
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

const DAY = 86_400_000;

test("words typed in the search while a coupon opens on a slow line all arrive", async ({
  page,
  academy,
}) => {
  const code = `K${Date.now().toString(36)}`.toUpperCase();
  await academy.signInAsAdmin();
  const made = await page.request.post(`${API}/coupons`, {
    data: {
      code,
      discountType: "percentage",
      discountValue: 20,
      startsAt: new Date(Date.now() - DAY).toISOString(),
      expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/coupons");
  const row = page.getByRole("button", { name: code, exact: true });
  const search = page.getByRole("textbox", { name: "Search coupons" });
  const panel = page.getByRole("complementary", { name: "Coupon details" });
  await expect(row).toBeVisible({ timeout: 60_000 });

  // From here every answer is late.
  await page.route("**/*", async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue().catch(() => {});
  });
  await row.click();
  await search.click();
  // As a person types: the coupon opens in the middle of the word.
  await search.pressSequentially(code, { delay: 250 });
  await expect(panel.getByText(code).first()).toBeVisible();
  await expect(search).toHaveValue(code);
  await expect(search).toBeFocused();
});
