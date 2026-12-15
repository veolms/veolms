/**
 * The open lesson's card has an "Open in VS Code" button beside its Notes and
 * Quiz buttons. It offers VS Code and Antigravity, each a link to the editor
 * extension (`vscode://veolms.veolms/open?...`) naming this site, the course,
 * the lesson and what is open. A lesson that is not open has no such button.
 *
 * The browser cannot follow an editor's own address, so the test reads the
 * links the learner would press.
 *
 * The course is free and given to the learner. Its lesson 2 has a quiz.
 */
import { CONTROL_URL } from "./support/ports";
import { expect, openLesson, test } from "./support/test";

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
    ["Open in Antigravity", "antigravity"],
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
