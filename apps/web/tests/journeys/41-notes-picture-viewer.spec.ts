/**
 * A picture in a lesson's notes, full screen. A learner reading the notes
 * beside the player (`?view=notes`) clicks a picture: it opens in a viewer
 * named after the picture, where it can be zoomed in and out, and the
 * viewer closes with its Close button or with Esc. Focus goes back to the
 * picture in the note.
 *
 * The picture is SVG kept in the note itself, so it needs no media
 * storage.
 */
import { CONTROL_URL } from "./support/ports";
import { expect, test, type TestCourse } from "./support/test";

const PICTURE_NAME = "A request going from the browser to the server";

const picture = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 160"><rect width="320" height="160" fill="#0f172a"/><rect x="20" y="50" width="90" height="60" rx="8" fill="#38bdf8"/><rect x="210" y="50" width="90" height="60" rx="8" fill="#4ade80"/><line x1="110" y1="80" x2="210" y2="80" stroke="#e2e8f0" stroke-width="3"/></svg>`;

/** Lesson 1's notes: a line, then the picture with a caption. Published. */
async function writeNotesWithPicture(course: TestCourse) {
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
            content: [{ type: "text", text: "Every click sends a request." }],
          },
          {
            type: "image",
            svg: picture,
            alt: PICTURE_NAME,
            caption: [{ type: "text", text: "Out and back again." }],
            width: 1,
            align: "center",
          },
        ],
      },
      publish: true,
    }),
  });
  if (!response.ok) throw new Error(`Lesson notes: ${await response.text()}`);
}

test("a learner opens a note picture full screen, zooms it and closes it", async ({
  page,
  academy,
}) => {
  test.setTimeout(180_000);
  const course = await academy.createCourse();
  await writeNotesWithPicture(course);
  const learner = await academy.signedInLearner("picture_viewer");
  await academy.giveCourse(learner, course);

  await page.goto(`/learn/${course.slug}/lecture-1?view=notes`);
  const pictureButton = page.getByRole("button", {
    name: PICTURE_NAME,
    exact: true,
  });
  await expect(pictureButton).toBeVisible({ timeout: 60_000 });

  // A click opens the viewer, named after the picture, with its caption.
  await pictureButton.click();
  const viewer = page.getByRole("dialog", { name: PICTURE_NAME });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("img", { name: PICTURE_NAME })).toBeVisible();
  await expect(viewer.getByText("Out and back again.")).toBeVisible();

  // Zoom in, then zoom out is possible; zoomed all the way out, it is not.
  const zoomIn = viewer.getByRole("button", { name: "Zoom in" });
  const zoomOut = viewer.getByRole("button", { name: "Zoom out" });
  await expect(zoomOut).toBeDisabled();
  await zoomIn.click();
  await expect(zoomOut).toBeEnabled();
  await zoomOut.click();
  await expect(zoomOut).toBeDisabled();

  // Close: the viewer is gone, the learner is back on the picture.
  await viewer.getByRole("button", { name: "Close" }).click();
  await expect(viewer).toBeHidden();
  await expect(pictureButton).toBeFocused();
  await expect(page).toHaveURL(/view=notes/u);

  // Enter opens it again, from the keyboard, and Esc closes it.
  await page.keyboard.press("Enter");
  await expect(viewer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(pictureButton).toBeFocused();
  await expect(page).toHaveURL(/view=notes/u);
});
