/**
 * Undo on the Edit lesson page still works after a reload: a lesson title
 * changed, then the tab reloaded, and the header's Undo puts the old title
 * back.
 */
import { expect, test } from "./support/test";

const OLD_TITLE = "Buffers from the start";
const NEW_TITLE = "Buffers, renamed";

test("Undo still works after a reload", async ({ page, academy }) => {
  // The editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    lessons: [{ title: OLD_TITLE, preview: true }],
  });
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}`,
  );

  // ------------------------------------------------- a new title
  await page
    .getByRole("button", { name: "Edit lesson title" })
    .click({ timeout: 90_000 });
  const title = page.getByRole("textbox", { name: "Lesson title" });
  await title.fill(NEW_TITLE);
  await title.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: NEW_TITLE }),
  ).toBeVisible();

  // ------------------------------------------- the tab is reloaded
  // Reloading with a change waiting asks first.
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(
    page.getByRole("heading", { level: 1, name: NEW_TITLE }),
  ).toBeVisible({ timeout: 90_000 });

  // ------------------------------------- Undo: the old title is back
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: OLD_TITLE }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: NEW_TITLE }),
  ).toHaveCount(0);
});
