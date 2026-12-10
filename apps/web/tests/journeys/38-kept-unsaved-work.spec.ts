/**
 * Work typed on the Edit lesson page is kept on the computer: when the tab
 * crashes before it is saved, opening the page again puts it back ("Restored
 * your unsaved changes from ..."), Keep holds it, and Save lesson saves it.
 */
import { expect, test } from "./support/test";

const TEXT = "Kept through a crash.";

test("typing survives a crashed tab", async ({ page, academy }) => {
  // The editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const lessonPage = `/courses/${course.id}/edit/lessons/${course.lessons[0]!.id}?part=description`;

  // ------------------------------------ staff type, and do not save
  await page.goto(lessonPage);
  const description = page.getByRole("textbox", { name: "Lesson Description" });
  await expect(description).toBeVisible({ timeout: 90_000 });
  await description.click();
  await page.keyboard.type(TEXT);
  // Long enough for the typing to reach the disk.
  await page.waitForTimeout(1_500);

  // ------------------------------------------------- the tab crashes
  // Page.crash never answers, so the test waits for the crash itself.
  const cdp = await page.context().newCDPSession(page);
  const crashed = page.waitForEvent("crash");
  void cdp.send("Page.crash").catch(() => {});
  await crashed;

  // ----------------------------- opened again: the typing is offered back
  const again = await page.context().newPage();
  await again.goto(lessonPage);
  await expect(
    again.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible({ timeout: 90_000 });
  const restored = again.getByRole("textbox", { name: "Lesson Description" });
  await expect(restored).toContainText(TEXT);
  await again.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(again.getByText(/Restored your unsaved changes/u)).toHaveCount(
    0,
  );

  // ------------------------------------- Save lesson saves it for good
  const saved = again.waitForResponse(
    (response) =>
      response.request().method() === "PATCH" &&
      response.url().includes(`/lessons/${course.lessons[0]!.id}`) &&
      response.ok(),
  );
  await again.getByRole("button", { name: "Save lesson" }).click();
  await saved;
  await again.reload();
  await expect(
    again.getByRole("textbox", { name: "Lesson Description" }),
  ).toContainText(TEXT, { timeout: 90_000 });
  await expect(again.getByText(/Restored your unsaved changes/u)).toHaveCount(
    0,
  );
});
