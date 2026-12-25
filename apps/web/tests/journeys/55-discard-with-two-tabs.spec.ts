/**
 * Two tabs of the Edit lesson page each left different unsaved text in the
 * lesson's description and were closed. Opening the page again offers the
 * newer text; Discard takes the other tab's older text with it, so after a
 * reload nothing is offered again.
 */
import type { Page } from "@playwright/test";

import { storedDrafts } from "./support/kept-work";
import { expect, test } from "./support/test";

const FIRST = "Words typed in the first tab.";
const SECOND = "Words typed in the second tab.";
const DESCRIPTION = "lesson.description";
const AFTER_RELOAD = "Typed after the reload.";
const STORED = { timeout: 20_000 };

function description(page: Page) {
  return page.getByRole("textbox", { name: "Lesson Description" });
}

function restoredNotice(page: Page) {
  return page.getByText(/Restored your unsaved changes from/u);
}

test("Discard also removes the text another closed tab left in the same box", async ({
  page,
  academy,
}) => {
  // The editor is built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const lessonId = course.lessons[0]!.id;
  const lessonPage = `/courses/${course.id}/edit/lessons/${lessonId}?part=description`;
  const context = page.context();

  // --------------------------- the first tab types, and does not save
  await page.goto(lessonPage);
  await expect(description(page)).toBeVisible({ timeout: 90_000 });
  await description(page).click();
  await page.keyboard.type(FIRST);
  await expect
    .poll(() => storedDrafts(page, lessonId, DESCRIPTION), STORED)
    .toEqual([expect.stringContaining(FIRST)]);

  // ----------------------- a second tab, open at the same time, types more
  const second = await context.newPage();
  await second.goto(lessonPage);
  await expect(
    second.getByText("This lesson is also open in another tab."),
  ).toBeVisible({ timeout: 90_000 });
  await description(second).click();
  await second.keyboard.type(SECOND);
  // Two separate stored texts: one per tab. Only then are the tabs closed.
  await expect
    .poll(
      async () => (await storedDrafts(second, lessonId, DESCRIPTION)).sort(),
      STORED,
    )
    .toEqual([expect.stringContaining(FIRST), expect.stringContaining(SECOND)]);

  // ------------------------------------------------ both tabs are closed
  await second.close();
  await page.close();

  // ------------------- opened again: the newer text is offered, then Discard
  const again = await context.newPage();
  await again.goto(lessonPage);
  await expect(restoredNotice(again)).toBeVisible({ timeout: 90_000 });
  await expect(description(again)).toContainText(SECOND);
  await again.getByRole("button", { name: "Discard", exact: true }).click();
  // It asks first: the kept words can't be brought back.
  await again
    .getByRole("dialog", { name: "Discard your unsaved changes?" })
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(restoredNotice(again)).toHaveCount(0);
  await expect(description(again)).not.toContainText("Words typed");
  // Both stored texts are deleted: the second tab's and the older first one.
  await expect
    .poll(() => storedDrafts(again, lessonId, DESCRIPTION), STORED)
    .toEqual([]);

  // ---------------------------- after a reload nothing comes back, not even
  // the first tab's older text
  await again.reload();
  await expect(description(again)).toBeVisible({ timeout: 90_000 });
  // The page keeps typing only once it has read its kept work: typing here
  // and seeing it stored shows that read is over.
  await description(again).click();
  await again.keyboard.type(AFTER_RELOAD);
  await expect
    .poll(() => storedDrafts(again, lessonId, DESCRIPTION), STORED)
    .toContainEqual(expect.stringContaining(AFTER_RELOAD));
  await expect(restoredNotice(again)).toHaveCount(0);
  await expect(description(again)).not.toContainText("Words typed");
});

test("text discarded in one tab is not put back by another that was still reading it", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const lessonId = course.lessons[0]!.id;
  const partOf = (lesson: string) =>
    `/courses/${course.id}/edit/lessons/${lesson}?part=description`;
  const context = page.context();

  // ------- a tab goes away before its text is in the database: it leaves a copy
  await page.goto(partOf(lessonId));
  await expect(description(page)).toBeVisible({ timeout: 90_000 });
  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, options) {
      if (mode === "readwrite") throw new Error("The disk is busy.");
      return transaction.call(this, stores, mode, options);
    };
  });
  await description(page).click();
  await page.keyboard.type(FIRST);
  // Hidden, as a tab is on its way out (see 57-notes-typed-before-reload).
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            configurable: true,
            get: () => "hidden",
          });
          document.dispatchEvent(new Event("visibilitychange"));
          return JSON.stringify(Object.entries(localStorage));
        }),
      STORED,
    )
    .toContain(FIRST);
  await page.close();

  // ------------- another lesson's tab finds the copy, and its database is slow
  const slow = await context.newPage();
  await slow.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    const state = window as unknown as { asked?: true; answer: () => void };
    const answered = new Promise<void>((resolve) => {
      state.answer = resolve;
    });
    IDBFactory.prototype.open = function (name, version) {
      if (name !== "veolms-editor-drafts")
        return open.call(this, name, version);
      state.asked = true;
      const late = {} as { result: IDBDatabase } & Pick<
        IDBOpenDBRequest,
        "onsuccess"
      >;
      void answered.then(() => {
        const real = open.call(this, name, version);
        real.onsuccess = (event) => {
          late.result = real.result;
          late.onsuccess?.call(real, event);
        };
      });
      return late as IDBOpenDBRequest;
    };
  });
  await slow.goto(partOf(course.lessons[1]!.id));
  await slow.waitForFunction(() => "asked" in window, undefined, {
    timeout: 90_000,
  });

  // ------------------------------ the lesson's own tab: offered, then discarded
  const again = await context.newPage();
  await again.goto(partOf(lessonId));
  const answerSlowTab = () =>
    slow.evaluate(() => (window as unknown as { answer: () => void }).answer());
  // Either this tab waits for the slow one, or it offers the text before it:
  // the slow tab's late answer must do no harm in both.
  const offeredFirst = await restoredNotice(again)
    .waitFor({ timeout: 30_000 })
    .then(
      () => true,
      () => false,
    );
  if (!offeredFirst) await answerSlowTab();
  await expect(restoredNotice(again)).toBeVisible({ timeout: 90_000 });
  await expect(description(again)).toContainText(FIRST);
  await again.getByRole("button", { name: "Discard", exact: true }).click();
  await again
    .getByRole("dialog", { name: "Discard your unsaved changes?" })
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect
    .poll(() => storedDrafts(again, lessonId, DESCRIPTION), STORED)
    .toEqual([]);
  if (offeredFirst) await answerSlowTab();

  // The slow tab has read its kept work once its own typing is stored.
  await expect(description(slow)).toBeVisible({ timeout: 90_000 });
  await description(slow).click();
  await slow.keyboard.type(AFTER_RELOAD);
  await expect
    .poll(() => storedDrafts(again, course.lessons[1]!.id, DESCRIPTION), STORED)
    .toContainEqual(expect.stringContaining(AFTER_RELOAD));
  expect(await storedDrafts(again, lessonId, DESCRIPTION)).toEqual([]);
});

test("discarded text does not come back from a closed tab's copy that could not be stored", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  const lessonId = course.lessons[0]!.id;
  const context = page.context();
  // While "disk-busy" is set, no tab can write its kept work.
  await context.addInitScript(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, options) {
      if (mode === "readwrite" && localStorage.getItem("disk-busy"))
        throw new Error("The disk is busy.");
      return transaction.call(this, stores, mode, options);
    };
  });
  const lessonPage = `/courses/${course.id}/edit/lessons/${lessonId}?part=description`;

  // ---- text in the database, and more of it only in the tab's own copy
  await page.goto(lessonPage);
  await expect(description(page)).toBeVisible({ timeout: 90_000 });
  await description(page).click();
  await page.keyboard.type(FIRST);
  await expect
    .poll(() => storedDrafts(page, lessonId, DESCRIPTION), STORED)
    .toEqual([expect.stringContaining(FIRST)]);
  await page.evaluate(() => localStorage.setItem("disk-busy", "yes"));
  await page.keyboard.type(SECOND);
  // Hidden, as a tab is on its way out (see 57-notes-typed-before-reload).
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            configurable: true,
            get: () => "hidden",
          });
          document.dispatchEvent(new Event("visibilitychange"));
          return JSON.stringify(Object.entries(localStorage));
        }),
      STORED,
    )
    .toContain(SECOND);
  await page.close();

  // ---- opened again while the copy still cannot be stored: Discard
  const again = await context.newPage();
  await again.goto(lessonPage);
  await expect(restoredNotice(again)).toBeVisible({ timeout: 90_000 });
  await expect(description(again)).toContainText(FIRST);
  await again.evaluate(() => localStorage.removeItem("disk-busy"));
  await again.getByRole("button", { name: "Discard", exact: true }).click();
  await again
    .getByRole("dialog", { name: "Discard your unsaved changes?" })
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect
    .poll(() => storedDrafts(again, lessonId, DESCRIPTION), STORED)
    .toEqual([]);

  // ---- the next visit can store it, and must not
  await again.reload();
  await expect(description(again)).toBeVisible({ timeout: 90_000 });
  await description(again).click();
  await again.keyboard.type(AFTER_RELOAD);
  await expect
    .poll(() => storedDrafts(again, lessonId, DESCRIPTION), STORED)
    .toEqual([expect.stringContaining(AFTER_RELOAD)]);
  await expect(restoredNotice(again)).toHaveCount(0);
  await expect(description(again)).not.toContainText("Words typed");
});
