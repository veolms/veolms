/**
 * The curriculum's lesson card. It has no tabs: Quiz, Practice and Notes
 * live on the Edit lesson page. The card shows the lesson's Description and
 * Resources at once. Staff write the description and add a file there, then
 * press the card's Save, and a learner who has the course sees both on the
 * lesson page.
 *
 * The test API keeps uploaded files in memory (fake-object-storage.ts): the
 * browser's upload to the link the API signed is handed to it here.
 */
import type { BrowserContext } from "@playwright/test";

import { CONTROL_URL } from "./support/ports";
import { expect, lessonInList, openLesson, test } from "./support/test";

const RESOURCE = "steeping-chart.pdf";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};

/** Stands in for object storage on the test API's signed upload links. */
async function acceptUploads(context: BrowserContext) {
  await context.route("http://127.0.0.1:9/**", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const received = await fetch(`${CONTROL_URL}/storage/uploads`, {
        method: "POST",
        body: JSON.stringify({ url: request.url() }),
      });
      await route.fulfill({ status: received.ok ? 200 : 500, headers: CORS });
      return;
    }
    await route.fulfill({ status: 200, headers: CORS });
  });
}

test("staff edit a lesson's description and add a resource on the curriculum card, and a learner sees both", async ({
  page,
  academy,
}) => {
  // The course editor, then the learner's lesson page, are each built on
  // first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await acceptUploads(page.context());
  await academy.signInAsAdmin();

  // ------------------------------------------ staff: the card, no tabs
  await page.goto(`/courses/${course.id}/edit/curriculum`);
  await page.getByText("1. Lesson 1").click({ timeout: 90_000 });
  const description = page.getByRole("textbox", {
    name: "Lesson Description",
  });
  await expect(description).toBeVisible({ timeout: 90_000 });
  for (const name of ["Notes", "Quiz", "Practice", "Description"]) {
    await expect(page.getByRole("tab", { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(
      0,
    );
  }

  // ------------------------------- a description and a file, then Save
  await description.click();
  await page.keyboard.type("Steep for three minutes.");
  await page.getByLabel("Choose files", { exact: true }).setInputFiles({
    name: RESOURCE,
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await expect(page.getByText(RESOURCE, { exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Lesson changes saved successfully."),
  ).toBeVisible({ timeout: 60_000 });

  // ------------------------------------------ a learner sees both
  const learner = await academy.signedInLearner("card_reader");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await expect(page.getByText("Steep for three minutes.")).toBeVisible({
    timeout: 90_000,
  });
  await lessonInList(page, 1).hover();
  await page
    .getByRole("button", { name: "More for Lesson 1", exact: true })
    .click();
  await page.getByRole("menuitem", { name: /^Resources \(1\)/u }).click();
  await expect(
    page.getByRole("menuitem", { name: `Download ${RESOURCE}` }),
  ).toBeVisible();
});

test("Cancel on the curriculum card puts the description back and keeps a resource uploaded meanwhile", async ({
  page,
  academy,
}) => {
  // The course editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await acceptUploads(page.context());
  await academy.signInAsAdmin();

  // ------------------------------------- a saved description to go back to
  await page.goto(`/courses/${course.id}/edit/curriculum`);
  await page.getByText("1. Lesson 1").click({ timeout: 90_000 });
  const description = page.getByRole("textbox", {
    name: "Lesson Description",
  });
  await expect(description).toBeVisible({ timeout: 90_000 });
  await description.click();
  await page.keyboard.type("Steep for three minutes.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByText("Lesson changes saved successfully."),
  ).toBeVisible({ timeout: 60_000 });

  // ------------------- a new description and a file, then Cancel
  await description.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Boil it for ten minutes.");
  await expect(description).toContainText("Boil it for ten minutes.");
  await page.getByLabel("Choose files", { exact: true }).setInputFiles({
    name: RESOURCE,
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await expect(page.getByText(RESOURCE, { exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  // ------------------- opened again: the old description, the file stays
  await page.getByText("1. Lesson 1").click();
  await expect(description).toBeVisible({ timeout: 60_000 });
  await expect(description).toContainText("Steep for three minutes.");
  await expect(description).not.toContainText("Boil it for ten minutes.");
  await expect(page.getByText(RESOURCE, { exact: true })).toBeVisible();
});
