/**
 * A lesson title typed on the curriculum and not saved is put back when the
 * page opens again. Staff click into the restored title and then press
 * Discard: leaving the box must not send the title (Discard would come too
 * late), so the saved title is still the lesson's after a reload.
 */
import { expect, test } from "./support/test";

const RENAMED = "Lesson 1 renamed";

test("a restored lesson title that was clicked into and then discarded leaves the saved title alone", async ({
  page,
  academy,
}) => {
  // The course editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();

  // ------------------------------ a new title typed, and not saved
  await page.goto(`/courses/${course.id}/edit/curriculum`);
  await expect(page.getByText("1. Lesson 1")).toBeVisible({ timeout: 90_000 });
  await page.getByRole("button", { name: "Edit lesson title" }).first().click();
  const title = page.getByPlaceholder("e.g. Introduction to React Hooks");
  await title.fill(RENAMED);
  // Long enough for the typing to reach the disk.
  await page.waitForTimeout(1_500);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();

  // ------------------------- opened again: the new title is put back
  await expect(
    page.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText(`1. ${RENAMED}`)).toBeVisible();

  // ------- clicked into, then Discard: the saved title is on screen again
  await page.getByRole("button", { name: "Edit lesson title" }).first().click();
  await expect(title).toHaveValue(RENAMED);
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(page.getByText(/Restored your unsaved changes/u)).toHaveCount(0);
  await expect(page.getByText(RENAMED)).toHaveCount(0);

  // ------------------- after a reload it is still the saved title
  await page.reload();
  await expect(page.getByText("1. Lesson 1", { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  // The kept work is read as the page opens; give it the time to show.
  await page.waitForTimeout(1_500);
  await expect(page.getByText(/Restored your unsaved changes/u)).toHaveCount(0);
  await expect(page.getByText(RENAMED)).toHaveCount(0);
});
