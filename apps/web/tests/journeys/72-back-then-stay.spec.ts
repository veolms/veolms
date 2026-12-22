/**
 * Back while something typed is not saved asks first, and Stay really stays:
 * the form keeps its address, and the next Back asks again. The dialog used
 * to wipe the page it was asked on from the tab's history.
 */
import { expect, test } from "./support/test";

test("Back, then Stay, keeps the new coupon and asks again", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/coupons");
  await page
    .getByRole("button", { name: "Create coupon" })
    .first()
    .click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/coupons\/create/u);
  const code = page.getByRole("textbox", { name: /code/iu }).last();
  await code.fill("STAYHERE");

  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  for (const time of ["first", "second"]) {
    await test.step(`the ${time} Back asks`, async () => {
      await page.goBack();
      await question.getByRole("button", { name: "Stay" }).click();
      await expect(question).toBeHidden();
      // The closed question's own Back step goes a moment later. A Back in
      // that same moment only takes that step, and loses nothing.
      await page.waitForFunction(
        () => !("__veolmsOverlayHistoryEntry" in (window.history.state ?? {})),
      );
      await expect(page).toHaveURL(/\/coupons\/create/u);
      await expect(code).toHaveValue("STAYHERE");
    });
  }

  await page.goBack();
  await question.getByRole("button", { name: "Leave" }).click();
  await expect(page).toHaveURL(/\/coupons$/u);
});
