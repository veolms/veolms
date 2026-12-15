/**
 * An old browser draft of the Edit lesson page (kept in localStorage before
 * unsaved work was kept in the browser's database) may be damaged. A field
 * of the wrong kind (a number as the lesson title) is dropped and the
 * readable one is offered with "Use mine"; a draft cut off half way is
 * ignored. Neither breaks the page, and no wrong value is ever offered.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

const WRITTEN = "Written in the old editor.";

function description(page: Page) {
  return page.getByRole("textbox", { name: "Lesson Description" });
}

test("a damaged old draft is partly kept and never breaks the page", async ({
  page,
  academy,
}) => {
  // The editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const lessonId = course.lessons[0]!.id;
  await academy.signInAsAdmin();
  const lessonPage = `/courses/${course.id}/edit/lessons/${lessonId}?part=description`;
  const draftKey = `veolms:lesson-editor-draft:${course.id}:${lessonId}:page`;

  await page.goto(lessonPage);
  await expect(description(page)).toBeVisible({ timeout: 90_000 });

  // ----------- an old draft: a number as the title, a word as "Published"
  await page.evaluate(
    ({ key, text }) =>
      window.localStorage.setItem(
        key,
        JSON.stringify({
          fields: { title: 123, isPublished: "yes", description: text },
          savedAt: new Date().toISOString(),
        }),
      ),
    { key: draftKey, text: WRITTEN },
  );
  await page.reload();

  // Only the readable field is offered; "Use mine" puts it back.
  const notice = page.getByRole("status").filter({
    hasText: /Someone saved this lesson after your unsaved changes/u,
  });
  await expect(notice).toBeVisible({ timeout: 90_000 });
  await notice.getByText("What changed").click();
  await expect(notice.getByRole("listitem")).toHaveText(["Description"]);
  await notice.getByRole("button", { name: "Use mine" }).click();
  await expect(description(page)).toContainText(WRITTEN);
  // The lesson keeps its own title.
  await expect(
    page.getByRole("heading", { name: "Lesson 1", level: 1 }),
  ).toBeVisible();

  // The lesson saves, and the saved page is as the person left it.
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().includes(`/lessons/${lessonId}`) &&
      response.ok(),
  );
  await page.getByRole("button", { name: "Save lesson" }).click();
  await saved;
  await page.reload();
  await expect(description(page)).toContainText(WRITTEN, { timeout: 90_000 });
  await expect(
    page.getByRole("heading", { name: "Lesson 1", level: 1 }),
  ).toBeVisible();

  // ------------------------ an old draft cut off half way is just ignored
  await page.evaluate(
    (key) =>
      window.localStorage.setItem(key, '{"fields":{"description":"Half writ'),
    draftKey,
  );
  await page.reload();
  await expect(description(page)).toBeVisible({ timeout: 90_000 });
  // The kept work is read as the page opens; give it the time to show.
  await page.waitForTimeout(1_500);
  await expect(page.getByText(/unsaved changes/u)).toHaveCount(0);
  await expect(description(page)).not.toContainText("Half writ");
});
