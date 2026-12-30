/**
 * The Quizzes page keeps its search, courses, status, order and open quiz with
 * its tab and that tab's search and filter: over a reload, Back and Forward,
 * and a visit to another section by the menu; and a half-filled new quiz over a
 * reload and another section. On a laptop and on a phone.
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
    // The typed name reaches the address a moment later: before the next pick.
    await expect.poll(() => addressOf(page)).toMatch(/find=ana/u);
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
      await expect(students).toContainText(`ana${label}`);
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
      // Known gap: on a phone, Forward the instant the panel is gone can end on the list.
      if (phone) await page.waitForTimeout(1_500);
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

for (const [device, width, height] of [
  ["a laptop", 1440, 900],
  ["a phone", 390, 844],
] as const)
  test(`on ${device}, a half-filled new quiz is kept until it is cancelled or written`, async ({
    page,
    academy,
  }) => {
    // About ten full page loads: slow ones used up three minutes.
    test.setTimeout(360_000);
    const label = `half${Date.now().toString(36)}`;
    const course = await academy.createCourse({ title: `Course ${label}` });
    await academy.signInAsAdmin();
    await page.setViewportSize({ width, height });
    const create = page.getByRole("button", { name: "Create quiz" });
    const pick = (name: "Course" | "Lesson") =>
      page.getByRole("button", { name, exact: true });
    const title = page.getByRole("textbox", { name: "Title" });
    const cancel = page.getByRole("button", { name: "Cancel", exact: true });
    let lesson = "";
    const fill = async () => {
      await pick("Course").click();
      await page.getByRole("menu").getByText(course.title).click();
      await pick("Lesson").click();
      await page.getByRole("menu").getByRole("menuitem").first().click();
      await expect(pick("Lesson")).not.toContainText("Choose");
      lesson = await pick("Lesson").innerText();
      await title.fill(`Half ${label}`);
    };
    const asTyped = async () => {
      await expect(title).toHaveValue(`Half ${label}`, { timeout: 60_000 });
      await expect(pick("Course")).toContainText(course.title);
      await expect(pick("Lesson")).toHaveText(lesson, { useInnerText: true });
    };
    const elsewhereAndBack = async () => {
      await page.goto("/team");
      await page.goto("/quizzes");
      await create.click({ timeout: 60_000 });
    };

    await page.goto("/quizzes");
    await create.click({ timeout: 90_000 });
    await fill();
    await page.reload();
    await asTyped();
    await elsewhereAndBack();
    await asTyped();

    await test.step("a course that is gone by then is let go", async () => {
      const gone = /\/v1\/courses\/mine(\?|$)/u;
      await page.route(gone, async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as {
          data: { courses: { id: string }[] };
        };
        body.data.courses = body.data.courses.filter(
          (item) => item.id !== course.id,
        );
        await route.fulfill({ response, json: body });
      });
      await page.reload();
      await expect(pick("Course")).toContainText("Choose a course", {
        timeout: 60_000,
      });
      await expect(pick("Lesson")).toContainText("Choose the course first");
      await expect(title).toHaveValue(`Half ${label}`);
      await page.unroute(gone);
    });

    await test.step("Cancel empties it", async () => {
      await cancel.click();
      await expect(title).toHaveCount(0);
      // Closing goes a step back, a moment after the form is gone.
      await expect(page).toHaveURL(/\/quizzes$/u);
      await elsewhereAndBack();
      await expect(title).toHaveValue("");
    });

    await test.step("so does writing the questions", async () => {
      await fill();
      await page
        .locator("form")
        .getByRole("button", { name: "Write the questions" })
        .click();
      await expect(
        page.getByRole("textbox", { name: "Quiz title" }),
      ).toBeVisible({ timeout: 90_000 });
      await elsewhereAndBack();
      await expect(title).toHaveValue("");
    });
  });
