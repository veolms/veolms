/**
 * Ways into the Edit lesson page from the lesson page. Staff who may change
 * the curriculum find "Edit lesson" first in a lesson card's More menu: it
 * opens the lesson's page on Content, in the same tab. Over the note viewer
 * the header's "Edit" reads "Edit notes": it opens the page on Notes, ready
 * to type.
 *
 * Lesson 1's notes are written and published through the control server.
 */
import { CONTROL_URL } from "./support/ports";
import {
  expect,
  lessonInList,
  openLesson,
  test,
  type TestCourse,
} from "./support/test";

/** Publishes lesson 1's notes as its owner would. */
async function writeNotes(course: TestCourse) {
  const response = await fetch(`${CONTROL_URL}/lesson-notes`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
      doc: {
        schemaVersion: 1,
        blocks: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "Servers answer requests." }],
          },
        ],
      },
      publish: true,
    }),
  });
  if (!response.ok) throw new Error(`Lesson notes: ${await response.text()}`);
}

test("staff open Edit lesson from a lesson card's More menu", async ({
  page,
  academy,
}) => {
  // The lesson page, then the Edit lesson page, are each built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const lesson = course.lessons[0]!;
  await writeNotes(course);
  await academy.signInAsAdmin();

  await openLesson(page, course, 1);
  await lessonInList(page, 1).hover({ timeout: 90_000 });
  await page
    .getByRole("button", { name: "More for Lesson 1", exact: true })
    .click();
  await expect(page.getByRole("menuitem").first()).toHaveAccessibleName(
    "Edit lesson",
  );
  await page.getByRole("menuitem", { name: "Edit lesson" }).click();

  // The same tab, on Content.
  await expect(page).toHaveURL(
    new RegExp(
      `/courses/${course.id}/edit/lessons/${lesson.id}\\?part=content$`,
      "u",
    ),
    { timeout: 60_000 },
  );
  await expect(
    page
      .getByRole("navigation", { name: "Lesson parts" })
      .getByRole("button", { name: /^Content/u }),
  ).toHaveAttribute("aria-current", "page", { timeout: 90_000 });
});

test("staff press Edit notes over the note viewer", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const lesson = course.lessons[0]!;
  await writeNotes(course);
  await academy.signInAsAdmin();

  await openLesson(page, course, 1);
  await lessonInList(page, 1).hover({ timeout: 90_000 });
  await page
    .getByRole("button", { name: "More for Lesson 1", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Notes", exact: true }).click();
  await expect(page).toHaveURL(/view=notes/u);
  await expect(page.getByText("Servers answer requests.")).toBeVisible({
    timeout: 60_000,
  });

  await page.getByRole("link", { name: /^Edit notes/u }).click();

  // The same tab, on Notes, with the note ready to type in.
  await expect(page).toHaveURL(
    new RegExp(
      `/courses/${course.id}/edit/lessons/${lesson.id}\\?part=notes$`,
      "u",
    ),
    { timeout: 60_000 },
  );
  const notes = page.getByRole("textbox", { name: "Lesson notes" });
  await expect(notes).toBeFocused({ timeout: 90_000 });
  await page.keyboard.type("Ready.");
  await expect(notes).toContainText("Ready.");
});
