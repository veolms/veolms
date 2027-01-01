/**
 * The course's own address opens the lesson the learner had open last, and a
 * link names its lesson by id: the page looks up the lesson's number in the
 * course's list. The list it has at first can be older than the course.
 * Until the lesson is found, no other lesson's quiz starts (that would use
 * up a try), and the learner's place in the course stays as it was.
 */
import type { Page } from "@playwright/test";
import type { CoursePublicCurriculum } from "@veolms/contracts";

import { PORTS } from "./support/ports";
import {
  type Academy,
  expect,
  expectVideoToPlay,
  lessonInList,
  openLesson,
  test,
  type TestCourse,
  type TestLearner,
} from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

/** The course's lessons as the server lists them now. */
async function listNow(
  page: Page,
  course: TestCourse,
): Promise<CoursePublicCurriculum> {
  const response = await page.request.get(
    `${API}/courses/${course.slug}/curriculum`,
  );
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { data: CoursePublicCurriculum }).data;
}

/** The list from before this lesson was added. */
function listWithout(
  list: CoursePublicCurriculum,
  lessonId: string,
): CoursePublicCurriculum {
  return {
    ...list,
    version: "before-the-change",
    sections: list.sections.map((section) => ({
      ...section,
      lessons: section.lessons?.filter(({ id }) => id !== lessonId),
    })),
  };
}

/**
 * The site still has its older list of the course, and the server's word on
 * the course does not come before `serverAnswers` is called.
 */
async function openWithOlderList(
  page: Page,
  course: TestCourse,
  older: CoursePublicCurriculum,
) {
  let serverAnswers = () => {};
  const held = new Promise<void>((resolve) => (serverAnswers = resolve));
  await page.route(
    (url) => url.pathname === `/static/courses/${course.slug}/curriculum.json`,
    (route) => route.fulfill({ json: older }),
  );
  await page.route(
    (url) => url.pathname.endsWith(`/courses/${course.slug}/access`),
    async (route) => {
      await held;
      // The page may have been closed meanwhile.
      await route.continue().catch(() => undefined);
    },
  );
  return { serverAnswers };
}

const questionOf = (name: string) => `What does ${name} do?`;

/** A quiz of one question and one try on lesson N. */
function quizOn(
  academy: Academy,
  course: TestCourse,
  lesson: number,
  name: string,
) {
  return academy.createQuiz(course, lesson, {
    title: `${name} quiz`,
    questions: [
      {
        questionType: "single_choice",
        prompt: questionOf(name),
        points: 1,
        options: [
          { text: "This", isCorrect: true },
          { text: "That", isCorrect: false },
        ],
      },
    ],
  });
}

/** Which quizzes the page has started a try of, in the order they started. */
function triesStarted(page: Page) {
  const started: string[] = [];
  page.on("request", (request) => {
    const quiz = /\/quiz-assignments\/([^/]+)\/attempts$/u.exec(
      new URL(request.url()).pathname,
    )?.[1];
    // Each quiz once: starting it again gives back the try that is open.
    if (quiz && request.method() === "POST" && !started.includes(quiz)) {
      started.push(quiz);
    }
  });
  return started;
}

const at = (course: TestCourse, lesson: number) =>
  new RegExp(`/learn/${course.slug}/lecture-${lesson}(\\?|$)`, "u");

const NAMES = ["Boxes", "Floats", "Grid", "Subgrid"];

/** Who each course was given to. */
const learnerOf = new Map<TestCourse, TestLearner>();

async function courseOf(academy: Academy, lessons: number) {
  const course = await academy.createCourse({
    lessons: NAMES.slice(0, lessons).map((title) => ({ title })),
  });
  const learner = await academy.signedInLearner("lookup");
  await academy.giveCourse(learner, course);
  learnerOf.set(course, learner);
  return course;
}

/** Opens a quiz from its card on the Quizzes page. */
const startQuiz = (page: Page, name: string) =>
  page
    .getByRole("article")
    .filter({ hasText: `${name} quiz` })
    .getByRole("button", { name: "Start quiz" })
    .click();

/** Long enough for a quiz on screen to have started its try. */
const settled = (page: Page) => page.waitForTimeout(3_000);

test("a link to a new lesson's quiz starts that quiz only, not the one of the lesson the page had", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  await quizOn(academy, course, 1, "Boxes");
  const wanted = await quizOn(academy, course, 3, "Grid");
  const started = triesStarted(page);
  const { serverAnswers } = await openWithOlderList(
    page,
    course,
    listWithout(await listNow(page, course), course.lessons[2]!.id),
  );
  const quizzesKnown = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith("/me/quizzes"),
  );
  await page.goto(
    `/learn/${course.slug}?lessonId=${course.lessons[2]!.id}&view=quiz`,
  );
  await quizzesKnown;
  await expect(lessonInList(page, 2)).toBeVisible();
  await settled(page);

  serverAnswers();
  await expect(
    page.getByText(questionOf("Grid"), { exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(at(course, 3));
  expect(started).toEqual([wanted.assignmentId]);
});

test("a quiz opened from Quizzes starts that quiz only, not the one of the course's first lesson", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  await quizOn(academy, course, 1, "Boxes");
  const wanted = await quizOn(academy, course, 3, "Grid");
  const other = await academy.createCourse();
  const first = await quizOn(academy, other, 1, "Colours");
  await academy.giveCourse(learnerOf.get(course)!, other);
  const started = triesStarted(page);

  // A quiz of another course first: the page has a quiz's code from then on.
  await page.goto("/quizzes");
  await startQuiz(page, "Colours");
  await expect(
    page.getByText(questionOf("Colours"), { exact: true }),
  ).toBeVisible();
  await page.goBack();
  await startQuiz(page, "Grid");

  await expect(
    page.getByText(questionOf("Grid"), { exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(at(course, 3));
  expect(started).toEqual([first.assignmentId, wanted.assignmentId]);
});

test("a link to the quiz of a lesson that is gone opens a lesson and starts no quiz", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  const boxes = await quizOn(academy, course, 1, "Boxes");
  await quizOn(academy, course, 3, "Grid");
  await academy.unpublishLesson(course, 3);
  const started = triesStarted(page);

  await page.goto(
    `/learn/${course.slug}?lessonId=${course.lessons[2]!.id}&view=quiz`,
  );
  await expect(page).toHaveURL(at(course, 1));
  await settled(page);
  expect(started).toEqual([]);
  await expect(
    page.getByRole("region", { name: "Lesson video player for Boxes" }),
  ).toBeVisible();

  // That lesson's own quiz opens when the learner asks for it.
  await lessonInList(page, 1).hover();
  await page.getByRole("button", { name: /^Quiz for lecture 1: /u }).click();
  await expect(
    page.getByText(questionOf("Boxes"), { exact: true }),
  ).toBeVisible();
  expect(started).toEqual([boxes.assignmentId]);
});

test("a course opened at its newest lesson stays there while the page has an older list", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  const older = listWithout(await listNow(page, course), course.lessons[2]!.id);
  await openLesson(page, course, 3);
  await expect(lessonInList(page, 3)).toBeVisible();

  // A tab of its own, as opened the next day: this one knows the course.
  const next = await page.context().newPage();
  await page.close();
  const { serverAnswers } = await openWithOlderList(next, course, older);
  await next.goto(`/learn/${course.slug}`);
  await expect(lessonInList(next, 2)).toBeVisible();
  await settled(next);
  serverAnswers();
  await expect(next).toHaveURL(at(course, 3));
  await expect(
    next.getByRole("region", { name: "Lesson video player for Grid" }),
  ).toBeVisible();
});

test("a course closed while its lesson is looked up opens at that lesson the next time", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 4);
  // Without Grid, number 3 is Subgrid.
  const older = listWithout(await listNow(page, course), course.lessons[2]!.id);
  await openLesson(page, course, 3);
  await expect(lessonInList(page, 4)).toBeVisible();

  const early = await page.context().newPage();
  await page.close();
  await openWithOlderList(early, course, older);
  await early.goto(`/learn/${course.slug}`);
  await expect(lessonInList(early, 3)).toBeVisible();
  // Gone again before the page stops looking (8 seconds).
  await settled(early);

  const later = await page.context().newPage();
  await early.close();
  await later.goto(`/learn/${course.slug}`);
  await expect(later).toHaveURL(at(course, 3));
  await expect(
    later.getByRole("region", { name: "Lesson video player for Grid" }),
  ).toBeVisible();
});

test("a quiz opened by hand while the last lesson is looked up is the one that starts", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 4);
  await quizOn(academy, course, 3, "Grid");
  const chosen = await quizOn(academy, course, 4, "Subgrid");
  const older = listWithout(await listNow(page, course), course.lessons[2]!.id);
  await openLesson(page, course, 3);
  await expect(lessonInList(page, 4)).toBeVisible();

  const next = await page.context().newPage();
  await page.close();
  const started = triesStarted(next);
  await openWithOlderList(next, course, older);
  await next.goto(`/learn/${course.slug}`);
  // The older list has Subgrid as number 3, the number Grid was kept with.
  await lessonInList(next, 3).hover();
  await next.getByRole("button", { name: /^Quiz for lecture 3: /u }).click();
  await expect(
    next.getByText(questionOf("Subgrid"), { exact: true }),
  ).toBeVisible();
  expect(started).toEqual([chosen.assignmentId]);
});

test("a new quiz opened from Quizzes is found when the page has the course's older list", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  await quizOn(academy, course, 1, "Boxes");
  const second = await quizOn(academy, course, 2, "Floats");
  const third = await quizOn(academy, course, 3, "Grid");
  const started = triesStarted(page);
  const older = listWithout(await listNow(page, course), course.lessons[2]!.id);
  // Quizzes names the course by its id. The first answer is from before the
  // third lesson; the next one waits.
  let asked = 0;
  let listComes = () => {};
  const held = new Promise<void>((resolve) => (listComes = resolve));
  await page.route(
    (url) => url.pathname.endsWith(`/courses/${course.id}/curriculum`),
    async (route) => {
      asked += 1;
      if (asked === 1) {
        return route.fulfill({
          response: await route.fetch(),
          json: { success: true, data: older },
        });
      }
      await held;
      return route.continue();
    },
  );
  await page.goto("/quizzes");
  await startQuiz(page, "Floats");
  await expect(
    page.getByText(questionOf("Floats"), { exact: true }),
  ).toBeVisible();
  await page.goBack();
  // A few minutes later the page asks for the course again.
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 5 * 60_000;
  });
  await startQuiz(page, "Grid");
  await expect.poll(() => asked).toBe(2);
  await settled(page);
  listComes();

  await expect(
    page.getByText(questionOf("Grid"), { exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(at(course, 3));
  expect(started).toEqual([second.assignmentId, third.assignmentId]);
});

test("a lesson chosen by hand while the last one is looked up is the one that stays", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  const older = listWithout(await listNow(page, course), course.lessons[2]!.id);
  await openLesson(page, course, 3);
  await expect(lessonInList(page, 3)).toBeVisible();

  const next = await page.context().newPage();
  await page.close();
  const { serverAnswers } = await openWithOlderList(next, course, older);
  await next.goto(`/learn/${course.slug}`);
  await lessonInList(next, 2).click();
  await expect(next).toHaveURL(at(course, 2));
  serverAnswers();
  await expect(lessonInList(next, 3)).toBeVisible();
  await expect(next).toHaveURL(at(course, 2));

  // And it is the place kept.
  const later = await next.context().newPage();
  await next.close();
  await later.goto(`/learn/${course.slug}`);
  await expect(later).toHaveURL(at(course, 2));
});

test("a lesson that is not found in time leaves the page with one that is", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  const older = listWithout(await listNow(page, course), course.lessons[2]!.id);
  await openLesson(page, course, 3);
  await expect(lessonInList(page, 3)).toBeVisible();

  const next = await page.context().newPage();
  await page.close();
  await openWithOlderList(next, course, older);
  await next.goto(`/learn/${course.slug}`);
  // The page looks for 8 seconds.
  await expect(next).toHaveURL(at(course, 1), { timeout: 20_000 });
  await expect(
    next.getByRole("region", { name: "Lesson video player for Boxes" }),
  ).toBeVisible();
});

test("a video chosen while a quiz link is looked up plays, and starts no quiz", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  await quizOn(academy, course, 2, "Floats");
  const started = triesStarted(page);
  const older = listWithout(await listNow(page, course), course.lessons[2]!.id);
  await openWithOlderList(page, course, older);
  await page.goto(
    `/learn/${course.slug}?lessonId=${course.lessons[2]!.id}&view=quiz`,
  );
  await lessonInList(page, 2).click();
  await expect(page).toHaveURL(at(course, 2));
  await expect(
    page.getByRole("region", { name: "Lesson video player for Floats" }),
  ).toBeVisible();
  await settled(page);
  expect(started).toEqual([]);
});

test("a quiz link whose list of the course never comes ends in an open lesson, and starts no quiz", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  await quizOn(academy, course, 1, "Boxes");
  const started = triesStarted(page);
  await page.route(
    (url) => url.pathname.endsWith(`/courses/${course.slug}/curriculum`),
    () => undefined,
  );
  await page.goto(
    `/learn/${course.slug}/lecture-1?lessonId=${course.lessons[2]!.id}&view=quiz`,
  );
  // The page looks for 8 seconds. Without the list it has no lesson names.
  await expect(
    page.getByRole("region", { name: /^Lesson video player/u }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("region", { name: "Lesson quiz" })).toBeHidden();
  await expectVideoToPlay(page);
  await settled(page);
  expect(started).toEqual([]);
});

test("a quiz link whose list of the course fails says so, and starts no quiz", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  await quizOn(academy, course, 1, "Boxes");
  const started = triesStarted(page);
  await page.route(
    (url) => url.pathname.endsWith(`/courses/${course.slug}/curriculum`),
    (route) => route.fulfill({ status: 500, json: {} }),
  );
  await page.goto(
    `/learn/${course.slug}/lecture-1?lessonId=${course.lessons[2]!.id}&view=quiz`,
  );
  await expect(page.getByText(/^We couldn't load this course\./u)).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Lesson quiz" })).toBeHidden();
  await settled(page);
  expect(started).toEqual([]);
});

test("a quiz link whose list of the course comes after 10 seconds still leads to its quiz", async ({
  page,
  academy,
}) => {
  const course = await courseOf(academy, 3);
  await quizOn(academy, course, 1, "Boxes");
  const wanted = await quizOn(academy, course, 3, "Grid");
  const started = triesStarted(page);
  let listComes = () => {};
  const held = new Promise<void>((resolve) => (listComes = resolve));
  await page.route(
    (url) => url.pathname.endsWith(`/courses/${course.slug}/curriculum`),
    async (route) => {
      await held;
      await route.continue();
    },
  );
  const asked = page.waitForRequest((request) =>
    new URL(request.url()).pathname.endsWith(
      `/courses/${course.slug}/curriculum`,
    ),
  );
  await page.goto(
    `/learn/${course.slug}?lessonId=${course.lessons[2]!.id}&view=quiz`,
  );
  await asked;
  await page.waitForTimeout(10_000);
  listComes();

  await expect(
    page.getByText(questionOf("Grid"), { exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(at(course, 3));
  expect(started).toEqual([wanted.assignmentId]);
});
