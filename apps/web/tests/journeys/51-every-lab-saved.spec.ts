/**
 * Every lab's changes are saved: on the Edit lesson page's Practice part
 * staff change lab 1, open lab 2, and press Save at the top; after a reload
 * lab 1 still has the change.
 */
import type { Page } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import { expect, test, type TestCourse } from "./support/test";

const LAB_1 = "Double it";
const LAB_2 = "Halve it";
const ADDED = " Zero doubles to zero.";

/** A published function lab on lesson 1, as staff leave it. */
async function makeLab(course: TestCourse, title: string, name: string) {
  const response = await fetch(`${CONTROL_URL}/note-labs`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
      title,
      statement: `Write ${name}(n).`,
      starter: `function ${name}(n) {\n  return -1;\n}\n`,
      answer: `function ${name}(n) {\n  return n * 2;\n}\n`,
      entry: { file: "index.js", name },
    }),
  });
  if (!response.ok) throw new Error(`Lab: ${await response.text()}`);
}

/** A lab in the "Labs in this lesson" list. */
function labInList(page: Page, title: string) {
  return page.getByRole("button", { name: new RegExp(title, "u") }).first();
}

test("Every lab's changes are saved", async ({ page, academy }) => {
  // The editor and the lab editor are built on first use.
  test.setTimeout(300_000);
  const course = await academy.createCourse({
    lessons: [{ title: "Numbers", preview: true }],
  });
  await makeLab(course, LAB_1, "double");
  await makeLab(course, LAB_2, "halve");
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=practice`,
  );
  const statement = page.getByRole("textbox", { name: "Problem statement" });

  // ----------------------------------------------------- change lab 1
  await labInList(page, LAB_1).click({ timeout: 90_000 });
  await expect(statement).toContainText("Write double(n).", {
    timeout: 60_000,
  });
  await statement.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(ADDED);
  await expect(statement).toContainText(ADDED.trim());

  // ------------------------------------------- open lab 2, then Save
  await labInList(page, LAB_2).click();
  await expect(statement).toContainText("Write halve(n).", { timeout: 60_000 });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status", { name: "Save state" })).toContainText(
    "Saved",
    { timeout: 60_000 },
  );

  // ------------------------------ after a reload, lab 1 has the change
  await page.reload();
  await labInList(page, LAB_1).click({ timeout: 90_000 });
  await expect(statement).toContainText("Write double(n).", {
    timeout: 60_000,
  });
  await expect(statement).toContainText(ADDED.trim());
  await expect(page.getByText(/Restored your unsaved changes/u)).toHaveCount(0);
});

test("a lab chosen for deletion can be brought back with Undo and removed again with Redo", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse({
    lessons: [{ title: "Numbers", preview: true }],
  });
  await makeLab(course, LAB_1, "double");
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=practice`,
  );

  await labInList(page, LAB_1).click({ timeout: 90_000 });
  await page.getByRole("tab", { name: "Settings" }).click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Delete lab" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("No labs yet", { exact: true })).toBeVisible({
    timeout: 30_000,
  });

  // Undo brings it back before anything is saved.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(labInList(page, LAB_1)).toBeVisible({ timeout: 30_000 });

  // Redo chooses it for deletion again, and Save then asks about it.
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(page.getByText("No labs yet", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toContainText("Save · 1");
});

test("Undo of a brand-new lab leaves no error behind", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse({
    lessons: [{ title: "Numbers", preview: true }],
  });
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=practice`,
  );

  await page
    .getByRole("button", { name: "New lab" })
    .click({ timeout: 90_000 });
  await page.getByRole("textbox", { name: "Lab title" }).fill("Triple it");
  await page.getByRole("button", { name: "Create and write it" }).click();
  await expect(
    page.getByRole("textbox", { name: "Problem statement" }),
  ).toBeVisible({ timeout: 60_000 });

  // Undo takes the new lab away again: the page shows no labs, not an error.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("No labs yet", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("The question could not be found.")).toHaveCount(
    0,
  );
});

test("a lab title cleared and left puts the name back and says why", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse({
    lessons: [{ title: "Numbers", preview: true }],
  });
  await makeLab(course, LAB_1, "double");
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=practice`,
  );
  await labInList(page, LAB_1).click({ timeout: 90_000 });
  await page.getByRole("tab", { name: "Settings" }).click({ timeout: 60_000 });

  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await title.fill("");
  await title.press("Tab");
  await expect(title).toHaveValue(LAB_1);
  await expect(page.getByText("A name can't be empty.")).toBeVisible();
});

test("Redo of a new lab keeps the lab list choice made after it was created", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse({
    lessons: [{ title: "Numbers", preview: true }],
  });
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=practice`,
  );
  await page
    .getByRole("button", { name: "New lab" })
    .click({ timeout: 90_000 });
  await page.getByRole("textbox", { name: "Lab title" }).fill("Triple it");
  await page.getByRole("button", { name: "Create and write it" }).click();
  await expect(
    page.getByRole("textbox", { name: "Problem statement" }),
  ).toBeVisible({ timeout: 60_000 });

  // Not shown in the lesson's lab list: saved at once, not an Undo step.
  const placement = page.getByRole("switch", {
    name: "Show in the lesson's lab list",
  });
  await expect(placement).toBeChecked();
  await placement.click();
  await expect(placement).not.toBeChecked();
  await expect(page.getByText("Saving…")).toHaveCount(0);

  // Undo takes the lab away, Redo brings it back: the choice is still off.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("No labs yet", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(
    page.getByRole("switch", { name: "Show in the lesson's lab list" }),
  ).not.toBeChecked({ timeout: 30_000 });
});

test("an Undo that fails while the page is edited can be tried again", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse({
    lessons: [{ title: "Numbers", preview: true }],
  });
  await academy.signInAsAdmin();
  await page.goto(
    `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=practice`,
  );
  await page
    .getByRole("button", { name: "New lab" })
    .click({ timeout: 90_000 });
  await page.getByRole("textbox", { name: "Lab title" }).fill("Quadruple it");
  await page.getByRole("button", { name: "Create and write it" }).click();
  const statement = page.getByRole("textbox", { name: "Problem statement" });
  await expect(statement).toBeVisible({ timeout: 60_000 });

  // The server is slow, then refuses, to take the new lab away.
  let refuse = true;
  await page.route("**/coding-exercises/*", async (route) => {
    if (refuse && route.request().method() === "DELETE") {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Try again later." } }),
      });
      return;
    }
    await route.continue();
  });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.click();
  // Meanwhile the page is edited, which starts a new line of changes.
  await statement.fill("Write quadruple(n).");
  await statement.press("Tab");
  await page.waitForTimeout(5_000);

  // The refused Undo is still there to try again, below the new edit.
  refuse = false;
  for (let tries = 0; tries < 6; tries += 1) {
    if (await page.getByText("No labs yet", { exact: true }).isVisible()) break;
    if (!(await undo.isEnabled())) break;
    await undo.click();
    await page.waitForTimeout(2_000);
  }
  await expect(page.getByText("No labs yet", { exact: true })).toBeVisible({
    timeout: 30_000,
  });
});
