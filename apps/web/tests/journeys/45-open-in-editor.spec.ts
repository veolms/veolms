/**
 * The open lesson's card has an "Open in VS Code" button beside its Notes and
 * Quiz buttons. It offers VS Code and Antigravity, each a link to the editor
 * extension (`vscode://veolms.veolms/open?...`) naming this site, the course,
 * the lesson and what is open. A lesson that is not open has no such button.
 *
 * The browser cannot follow an editor's own address, so the test reads the
 * links the learner would press.
 *
 * A function lab's own page has "Do it in VS Code" in its top bar, with the
 * same menu; its links name the lab too.
 *
 * The course is free and given to the learner. Its lesson 2 has a quiz; its
 * lesson 1 gets a lab for the lab page.
 */
import { CONTROL_URL } from "./support/ports";
import {
  expect,
  lessonInList,
  openLesson,
  test,
  type TestCourse,
} from "./support/test";

test("a learner finds links that open the lesson in VS Code or Antigravity", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ pricing: "free" });
  const learner = await academy.signedInLearner("editor_learner");
  await academy.giveCourse(learner, course);
  const lesson = course.lessons[1]!;
  const response = await fetch(`${CONTROL_URL}/lesson-extras`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: lesson.id,
      quiz: true,
    }),
  });
  if (!response.ok) throw new Error(`Lesson extras: ${await response.text()}`);

  await openLesson(page, course, 2);

  // One button, for the open lesson only.
  const openIn = page.getByRole("button", { name: /in your editor$/u });
  await expect(openIn).toHaveCount(1);
  await openIn.click();

  const site = new URL(page.url()).origin;
  for (const [name, scheme] of [
    ["Open in VS Code", "vscode"],
    ["Open in Antigravity", "antigravity-ide"],
  ] as const) {
    const href = await page
      .getByRole("menuitem", { name })
      .getAttribute("href");
    const link = new URL(href ?? "");
    expect(link.protocol).toBe(`${scheme}:`);
    expect(link.host).toBe("veolms.veolms");
    expect(link.pathname).toBe("/open");
    expect(Object.fromEntries(link.searchParams)).toEqual({
      site,
      course: course.id,
      lesson: lesson.id,
      kind: "quiz",
    });
  }
});

test("a learner finds Do it in VS Code on the quiz", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ pricing: "free" });
  const learner = await academy.signedInLearner("editor_quiz_learner");
  await academy.giveCourse(learner, course);
  const lesson = course.lessons[1]!;
  const response = await fetch(`${CONTROL_URL}/lesson-extras`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: lesson.id,
      quiz: true,
    }),
  });
  if (!response.ok) throw new Error(`Lesson extras: ${await response.text()}`);

  await openLesson(page, course, 2);
  await lessonInList(page, 2).hover();
  await page.getByRole("button", { name: /^Quiz for lecture 2: / }).click();

  await page.getByRole("button", { name: "Do it in VS Code" }).click();

  const site = new URL(page.url()).origin;
  for (const [name, scheme] of [
    ["Open in VS Code", "vscode"],
    ["Open in Antigravity", "antigravity-ide"],
  ] as const) {
    const href = await page
      .getByRole("menuitem", { name })
      .getAttribute("href");
    const link = new URL(href ?? "");
    expect(link.protocol).toBe(`${scheme}:`);
    expect(link.host).toBe("veolms.veolms");
    expect(link.pathname).toBe("/open");
    expect(Object.fromEntries(link.searchParams)).toEqual({
      site,
      course: course.id,
      lesson: lesson.id,
      kind: "quiz",
    });
  }

  await page.getByRole("menuitem", { name: "Open in VS Code" }).click();
  await expect(page.getByText("Nothing opened?")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "VS Code Marketplace" }),
  ).toHaveAttribute(
    "href",
    "https://marketplace.visualstudio.com/items?itemName=veolms.veolms",
  );
});

/** A published function lab on the course's lesson 1. */
async function lessonLab(course: TestCourse, noteOnly = false) {
  const response = await fetch(`${CONTROL_URL}/note-labs`, {
    method: "POST",
    body: JSON.stringify({
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
      title: "Double it",
      statement: "Write `double(n)`. It returns n times two.",
      starter: "function double(n) {\n  return 1;\n}\n",
      answer: "function double(n) {\n  return n * 2;\n}\n",
      entry: { file: "index.js", name: "double" },
      noteOnly,
    }),
  });
  if (!response.ok) throw new Error(`Lab setup: ${await response.text()}`);
  return (await response.json()) as { assignmentId: string };
}

test("a learner finds Do it in VS Code on a lab's page", async ({
  page,
  academy,
}) => {
  // The lab page is built on first use by the dev server.
  test.setTimeout(300_000);
  const course = await academy.createCourse({ pricing: "free" });
  const learner = await academy.signedInLearner("editor_lab_learner");
  await academy.giveCourse(learner, course);
  const lesson = course.lessons[0]!;
  await lessonLab(course);

  await openLesson(page, course, 1);
  await lessonInList(page, 1).hover();
  await page
    .getByRole("button", { name: "More for Lesson 1", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Coding practice" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/practice/${course.slug}/[^/]+`, "u"),
    { timeout: 60_000 },
  );

  await page
    .getByRole("button", { name: "Do it in VS Code" })
    .click({ timeout: 60_000 });

  const address = new URL(page.url());
  for (const [name, scheme] of [
    ["Open in VS Code", "vscode"],
    ["Open in Antigravity", "antigravity-ide"],
  ] as const) {
    const href = await page
      .getByRole("menuitem", { name })
      .getAttribute("href");
    const link = new URL(href ?? "");
    expect(link.protocol).toBe(`${scheme}:`);
    expect(link.host).toBe("veolms.veolms");
    expect(link.pathname).toBe("/open");
    expect(Object.fromEntries(link.searchParams)).toEqual({
      site: address.origin,
      course: course.id,
      lesson: lesson.id,
      kind: "lab",
      lab: address.pathname.split("/").pop(),
    });
  }

  // A real press, so a menu drawn under the full-screen page would fail here.
  await page.getByRole("menuitem", { name: "Open in VS Code" }).click();
  await expect(page.getByText("Nothing opened?")).toBeVisible();
});

test("a lab VS Code cannot open does not offer it", async ({
  page,
  academy,
}) => {
  test.setTimeout(300_000);
  // Paid, lesson 1 a free preview: its lab is open to practise before buying.
  const course = await academy.createCourse({ pricing: "paid" });
  const preview = await lessonLab(course);
  const notesOnly = await lessonLab(course, true);
  const learner = await academy.signedInLearner("editor_no_lab_learner");

  // The button waits for VS Code's own list of the course to answer.
  const openAndExpectNone = async (assignmentId: string) => {
    const list = page.waitForResponse(
      (response) =>
        response.url().includes(`/editor/courses/${course.id}/outline`),
      { timeout: 90_000 },
    );
    await page.goto(`/practice/${course.slug}/${assignmentId}`);
    await list;
    await expect(
      page.getByRole("button", { name: "Run", exact: true }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      page.getByRole("button", { name: "Do it in VS Code" }),
    ).toHaveCount(0);
  };

  // Not joined: VS Code lists joined courses only.
  await openAndExpectNone(preview.assignmentId);
  // Joined: a note-only lab is still not in that list.
  await academy.giveCourse(learner, course);
  await openAndExpectNone(notesOnly.assignmentId);
});
