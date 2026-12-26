/**
 * A form that was closed stays closed: on a phone, where a panel covers the
 * page and Back closes it, Back after Cancel leaves the list instead of
 * opening the form once more.
 */
import { expect, test } from "./support/test";

test("on a phone, Back after a cancelled new task does not open the form again", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await academy.signInAsAdmin();
  await page.goto("/tasks");
  await page
    .getByRole("button", { name: "New task" })
    .first()
    .click({ timeout: 60_000 });
  const form = page.getByRole("dialog", { name: "Task details" });
  await expect(form).toBeVisible();
  await expect(page).toHaveURL(/\/tasks\/new/u);

  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toBeHidden();
  await expect(page).not.toHaveURL(/\/tasks\/new/u);

  await page.goBack();
  await expect(page).not.toHaveURL(/\/tasks\/new/u);
  await expect(form).toBeHidden();
});
