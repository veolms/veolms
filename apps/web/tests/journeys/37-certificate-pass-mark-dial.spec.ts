/**
 * The certificate's "Completion required" share is a dial on Edit Course's
 * Extras page. Staff turn it with the keyboard (Home goes to 50, PageUp adds
 * 10, ArrowRight adds 1) to 85. The dial saves on its own once it rests, the
 * top bar says "All saved", and after a reload the dial shows 85 again.
 *
 * Also here, for certificates: the panel that issues one by hand closes on
 * Escape from its empty search, and reopened it still knows what is on its
 * way; a saved layout of a design closes without asking to discard it; and
 * the signer's name and title stay after a reload.
 */
import type { Page } from "@playwright/test";

import { expect, test, type TestCourse } from "./support/test";

/** The top bar's save words. */
function saveState(page: Page, words: string) {
  return page
    .getByRole("status", { name: "Save state" })
    .getByText(words, { exact: true });
}

test("staff turn the pass-mark dial with the keyboard to 85, and it stays after a reload", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({
    title: "Pass-mark dial journey",
    status: "published",
  });
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/courses/${course.id}/edit/extras`);

  const certificate = page.getByRole("switch", { name: "Toggle certificate" });
  await expect(certificate).toBeVisible({ timeout: 90_000 });
  if ((await certificate.getAttribute("aria-checked")) === "false") {
    await certificate.click();
    await expect(saveState(page, "All saved")).toBeVisible();
  }

  const dial = page.getByRole("slider", { name: "Completion required" });
  // The top bar may still say "All saved" from the switch, so wait for the
  // dial's own save of 85 before reloading.
  const saved85 = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response
        .url()
        .endsWith(`/certificates/admin/courses/${course.id}/settings`) &&
      response.request().postDataJSON()?.thresholdPercent === 85,
  );
  await dial.focus();
  await page.keyboard.press("Home");
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("PageUp");
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowRight");
  await expect(dial).toHaveAttribute("aria-valuenow", "85");
  await expect(dial).toHaveAttribute("aria-valuetext", "85 percent of lessons");
  expect((await saved85).ok()).toBe(true);
  await expect(saveState(page, "All saved")).toBeVisible();

  await page.reload();
  const turned = page.getByRole("slider", { name: "Completion required" });
  await expect(turned).toHaveAttribute("aria-valuenow", "85", {
    timeout: 90_000,
  });
  await expect(turned).toHaveAttribute(
    "aria-valuetext",
    "85 percent of lessons",
  );
});

test("a 6-lesson course shows 6 lesson squares, and picking the last asks for all 6 lessons (100%)", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  // Six published lessons and one draft lesson, which does not count.
  const course = await academy.createCourse({
    title: "Pass-mark mosaic squares journey",
    status: "published",
    lessons: [
      { preview: true },
      {},
      {},
      {},
      {},
      {},
      { title: "Not published yet", published: false },
    ],
  });
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/courses/${course.id}/edit/extras`);

  const certificate = page.getByRole("switch", { name: "Toggle certificate" });
  await expect(certificate).toBeVisible({ timeout: 90_000 });
  if ((await certificate.getAttribute("aria-checked")) === "false") {
    await certificate.click();
    await expect(saveState(page, "All saved")).toBeVisible();
  }

  const dial = page.getByRole("slider", { name: "Completion required" });
  await expect(dial).toBeVisible();
  // One square per lesson that counts, each named by its lesson.
  await expect(dial.getByLabel(/^Lesson \d+ of 6\b/)).toHaveCount(6);

  await dial.getByLabel(/^Lesson 6 of 6\b/).click();
  await expect(dial).toHaveAttribute("aria-valuenow", "100");
  await expect(page.getByText("100%", { exact: true })).toBeVisible();
  await expect(page.getByText("6 of 6 lessons", { exact: true })).toBeVisible();
});

/** Edit Course's Extras page, with the panel that issues a certificate open. */
async function openIssuePanel(page: Page, course: TestCourse) {
  await page.goto(`/courses/${course.id}/edit/extras`);
  const certificate = page.getByRole("switch", { name: "Toggle certificate" });
  await expect(certificate).toBeVisible({ timeout: 90_000 });
  if ((await certificate.getAttribute("aria-checked")) === "false") {
    await certificate.click();
    await expect(saveState(page, "All saved")).toBeVisible();
  }
  await page.getByRole("button", { name: /^Issued certificates/u }).click();
  await page.getByRole("button", { name: "Issue certificate" }).click();
  return page.getByRole("searchbox", { name: "Search learners" });
}

for (const { screen, size } of [
  { screen: "a laptop", size: { width: 1440, height: 900 } },
  { screen: "a tablet", size: { width: 1000, height: 800 } },
]) {
  test(`on ${screen}, Escape closes the issue panel from its search once nothing is typed there`, async ({
    page,
    academy,
  }) => {
    test.setTimeout(240_000);
    const course = await academy.createCourse({ status: "published" });
    await academy.signInAsAdmin();
    await page.setViewportSize(size);
    const search = await openIssuePanel(page, course);

    await search.fill("nobody");
    await search.press("Escape");
    await expect(search).toBeVisible();

    await search.fill("");
    await search.press("Escape");
    await expect(search).toBeHidden();
  });
}

test("a certificate still on its way when the panel is closed cannot be asked for again, and says why it failed", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse({ status: "published" });
  const learner = await academy.createLearner("certificate");
  await academy.giveCourse(learner, course);
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  // A test learner's name has a number in it, which no certificate prints.
  await page.route(
    "**/v1/certificates/admin/courses/*/candidates*",
    async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      for (const item of body.data.items) item.nameProblem = null;
      await route.fulfill({ response, json: body });
    },
  );
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let asked = 0;
  await page.route(
    "**/v1/certificates/admin/courses/*/issue",
    async (route) => {
      asked += 1;
      await gate;
      await route.fulfill({
        status: 409,
        json: {
          success: false,
          error: {
            code: "CONFLICT",
            message: "This one cannot be issued yet.",
          },
        },
      });
    },
  );

  await openIssuePanel(page, course);
  const issue = page.getByRole("button", {
    name: `Issue ${learner.displayName}'s certificate`,
  });
  await issue.click();
  await expect(issue).toHaveText("Issuing…");

  await page.getByRole("button", { name: "Close panel" }).click();
  await expect(issue).toBeHidden();
  await page.getByRole("button", { name: "Issue certificate" }).click();
  await expect(issue).toHaveText("Issuing…");
  await expect(issue).toBeDisabled();

  release();
  await expect(page.getByRole("alert")).toContainText(
    "This one cannot be issued yet.",
  );
  await expect(issue).toBeEnabled();
  expect(asked).toBe(1);
});

test("saving a design's layout closes it without asking to discard it", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  // An uploaded sheet, stood in: the built-in design under another name.
  const id = "11111111-1111-4111-8111-111111111111";
  let sheet: Record<string, unknown> | null = null;
  await page.route("**/v1/certificates/designs", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    sheet ??= {
      ...body.data.items[0],
      id,
      name: "My sheet",
      kind: "upload",
      isActive: false,
    };
    body.data.items.push(sheet);
    await route.fulfill({ response, json: body });
  });
  await page.route(`**/v1/certificates/designs/${id}`, async (route) => {
    sheet = { ...sheet, ...route.request().postDataJSON() };
    await route.fulfill({ json: { success: true, data: sheet } });
  });

  await page.goto("/platform/certificates");
  await page
    .getByRole("button", { name: "Place details" })
    .click({ timeout: 90_000 });
  const editor = page.getByRole("region", {
    name: "Place details on My sheet",
  });
  await editor
    .getByLabel("Certificate sheet. Arrow keys move the selected detail.")
    .press("ArrowRight");
  await editor.getByRole("button", { name: "Save layout" }).click();

  await expect(editor).toBeHidden();
  await expect(
    page.getByRole("dialog", { name: "Discard your layout changes?" }),
  ).toBeHidden();
});

test("the signer's name and title are saved, and Discard puts them back", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  await academy.signInAsAdmin();
  await page.goto("/platform/certificates");
  const name = page.getByRole("textbox", { name: "Signer's name" });
  const title = page.getByRole("textbox", { name: "Signer's title" });
  await expect(name).toBeVisible({ timeout: 90_000 });
  await name.fill("Asha Rao");
  await title.fill("Founder");
  await page.getByRole("button", { name: "Save signer" }).click();
  await expect(page.getByText("Signer saved.")).toBeVisible();

  await page.reload();
  await expect(name).toHaveValue("Asha Rao", { timeout: 90_000 });
  await expect(title).toHaveValue("Founder");

  await name.fill("Someone else");
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(name).toHaveValue("Asha Rao");
  await name.fill("");
  await title.fill("");
  await page.getByRole("button", { name: "Save signer" }).click();
  await expect(page.getByRole("button", { name: "Save signer" })).toBeHidden();
  await expect(name).toHaveValue("");
});
