/**
 * The Quizzes page keeps its search, courses, status, order and open quiz with
 * its tab and that tab's search and filter: over a reload, Back and Forward,
 * and a visit to another section by the menu. On a laptop and on a phone.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

const oneQuestion = [
  {
    questionType: "single_choice" as const,
    prompt: "2 + 2 = ?",
    points: 1,
    options: [
      { text: "4", isCorrect: true },
      { text: "5", isCorrect: false },
    ],
  },
];

const search = (page: Page) =>
  page.getByRole("searchbox", { name: "Search quizzes" });
const courses = (page: Page) =>
  page.getByRole("button", { name: /^Courses filter/u });
const status = (page: Page) =>
  page.getByRole("button", { name: /^Status filter/u });
const sort = (page: Page) => page.getByRole("button", { name: /^Order:/u });
const result = (page: Page) =>
  page.getByRole("button", { name: /^Result filter/u });
const studentSearch = (page: Page) =>
  page.getByRole("searchbox", { name: /^Search students/u });
const panel = (page: Page) => page.getByRole("button", { name: "Close panel" });
const addressOf = (page: Page) => {
  const { pathname, search: query } = new URL(page.url());
  return `${pathname}${query}`;
};

/** A choice in a filter's menu, waited for until the menu's step is gone. */
async function inMenu(
  page: Page,
  filter: typeof sort,
  choice: () => Promise<void>,
) {
  const step = () =>
    page.evaluate(
      () =>
        (history.state as Record<string, unknown> | null)
          ?.__veolmsOverlayHistoryEntry ?? "",
    );
  const before = await step();
  // A panel or sheet sliding moves the filters: press once they rest.
  let place = "";
  await expect
    .poll(async () => {
      const last = place;
      place = JSON.stringify(await filter(page).boundingBox());
      return place === last;
    })
    .toBe(true);
  await filter(page).click();
  await choice();
  await expect.poll(step).toBe(before);
}

const done = (page: Page) =>
  page.getByRole("button", { name: "Done", exact: true }).last().click();
const tick = (page: Page, filter: typeof sort, option: string) =>
  inMenu(page, filter, async () => {
    await page
      .locator("label")
      .filter({
        has: page.getByRole("checkbox", { name: option }),
      })
      .click();
    await done(page);
  });

for (const [device, width, height] of [
  ["a laptop", 1440, 900],
  ["a phone", 390, 844],
] as const)
  test(`on ${device}, the list and the open quiz are as left after a reload, Back and Forward, and another section`, async ({
    page,
    academy,
  }) => {
    test.setTimeout(180_000);
    const phone = width < 500;
    const label = `keep${Date.now().toString(36)}`;
    const course = await academy.createCourse({ title: `Course ${label}` });
    for (const name of ["ana", "bela"])
      await academy.giveCourse(
        await academy.createLearner(name + label),
        course,
      );
    // By name Alpha is first; newest first it would be Zulu.
    await academy.createQuiz(course, 1, {
      title: `Alpha ${label}`,
      questions: oneQuestion,
    });
    await academy.createQuiz(course, 2, {
      title: `Zulu ${label}`,
      questions: oneQuestion,
    });
    await academy.signInAsAdmin();
    await page.setViewportSize({ width, height });
    const go = async (name: string) => {
      if (!phone)
        return page.getByRole("link", { name, exact: true }).first().click();
      const bar = page.getByRole("navigation", { name: /mobile navigation/u });
      await expect(bar).toBeVisible({ timeout: 60_000 });
      const inBar = bar.getByRole("link", { name, exact: true });
      if (await inBar.count()) return inBar.click();
      await page.getByRole("button", { name: /^You/u }).click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    };
    /** On a phone the filters are in one window. */
    const filters = async (inside: () => Promise<void>) => {
      if (!phone) return inside();
      await inMenu(
        page,
        (p) => p.getByRole("button", { name: /^Filters/u }),
        async () => {
          await inside();
          await done(page);
        },
      );
    };
    await page.goto("/team");
    await go("Quizzes");
    await search(page).fill(label, { timeout: 60_000 });
    await expect.poll(() => addressOf(page)).toBe(`/quizzes?q=${label}`);
    await filters(async () => {
      await tick(page, courses, course.title);
      await tick(page, status, "Published");
      await inMenu(page, sort, async () => {
        await page.getByRole("radiogroup").getByText("Name (A-Z)").click();
        await done(page);
      });
    });
    await expect
      .poll(() => addressOf(page))
      .toMatch(/&course=[^&]+&status=published&sort=name$/u);
    const list = addressOf(page);
    const rows = page
      .getByRole("list", { name: "Quizzes list" })
      .getByRole("button", {
        name: new RegExp(`^(Alpha|Zulu) ${label}$`, "u"),
      });

    await rows.first().click();
    await page.getByRole("tab", { name: /Students/u }).click();
    const students = page.locator("[data-student]");
    await expect(students).toHaveCount(2);
    await studentSearch(page).fill("ana");
    await expect(students).toHaveCount(1);
    await tick(page, result, "Not attempted");
    await expect.poll(() => addressOf(page)).toMatch(/find=ana&result=/u);
    const left = addressOf(page);

    const listAsLeft = async () => {
      await expect(search(page)).toHaveValue(label, { timeout: 60_000 });
      await expect(rows.first()).toHaveAccessibleName(`Alpha ${label}`);
      await filters(async () => {
        await expect(courses(page)).toHaveAccessibleName(
          new RegExp(course.title, "u"),
        );
        await expect(status(page)).toHaveAccessibleName(/Published/u);
        await expect(sort(page)).toHaveAccessibleName("Order: Name (A-Z)");
      });
    };
    const quizAsLeft = async () => {
      await expect(
        page.getByRole("tab", { name: /Students/u }),
      ).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
      await expect(studentSearch(page)).toHaveValue("ana");
      // The button shows how many are picked.
      await expect(result(page)).toHaveText("1");
      await expect(students).toHaveCount(1);
      await expect.poll(() => addressOf(page)).toBe(left);
    };

    await test.step("a reload", async () => {
      await page.reload();
      await quizAsLeft();
      // A phone's sheet covers the list.
      if (!phone) await listAsLeft();
    });

    await test.step("Back and Forward", async () => {
      await page.goBack();
      await expect(panel(page)).toHaveCount(0);
      await expect.poll(() => addressOf(page)).toBe(list);
      // The list is looked at after: a phone's filter window is a step of its
      // own, and a new step after Back ends Forward.
      await page.goForward();
      await quizAsLeft();
      await page.goBack();
      await expect(panel(page)).toHaveCount(0);
      await listAsLeft();
      // Opening the filter window ended Forward on a phone: press the quiz.
      if (phone) await rows.first().click();
      else await page.goForward();
      await expect(panel(page)).toHaveCount(1);
    });

    await test.step("another section and back by the menu", async () => {
      // On a phone the menu is under the sheet: the quiz is closed first.
      if (phone) {
        await page.goBack();
        await expect(panel(page)).toHaveCount(0);
      }
      await go("Team");
      await expect(page).toHaveURL(/\/team/u);
      await go("Quizzes");
      if (!phone) await quizAsLeft();
      await listAsLeft();
      await expect.poll(() => addressOf(page)).toBe(phone ? list : left);
    });
  });
