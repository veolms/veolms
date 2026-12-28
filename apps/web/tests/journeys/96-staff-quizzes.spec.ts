/**
 * The staff Quizzes page: find a quiz, open it, change who can see it, open a
 * student, start a new quiz, and come back to the same place after a reload
 * and Back.
 */
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

test("staff find a quiz, change its status, open a student and start a new one", async ({
  page,
  academy,
}) => {
  const label = `quiz${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  const learner = await academy.createLearner(label);
  await academy.giveCourse(learner, course);
  const title = `Closures ${label}`;
  const quiz = await academy.createQuiz(course, 1, {
    title,
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which keyword declares a constant?",
        points: 1,
        options: [
          { text: "var", isCorrect: false },
          { text: "const", isCorrect: true },
        ],
      },
    ],
  });
  // The learner hands the quiz in, so that there is a result to open.
  await academy.signInAs(learner);
  const attempt = (await (
    await page.request.post(
      `${API}/quiz-assignments/${quiz.assignmentId}/attempts`,
      { data: {} },
    )
  ).json()) as {
    data: {
      id: string;
      questions: { id: string; options: { id: string }[] }[];
    };
  };
  const question = attempt.data.questions[0]!;
  await page.request.put(`${API}/quiz-attempts/${attempt.data.id}/answers`, {
    data: {
      answers: [
        {
          questionId: question.id,
          responseValue: { selectedOptionIds: [question.options[1]!.id] },
        },
      ],
    },
  });
  const handedIn = await page.request.post(
    `${API}/quiz-attempts/${attempt.data.id}/submit`,
    { data: {} },
  );
  expect(handedIn.ok(), await handedIn.text()).toBe(true);
  // The quiz's own address is for staff: a learner is sent home, as before.
  await page.goto(`/quizzes/${quiz.quizId}`);
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/u);
  await page.context().clearCookies();
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/quizzes");

  const search = page.getByRole("searchbox", { name: "Search quizzes" });
  await search.fill(label);
  await expect(page).toHaveURL(new RegExp(`[?&]q=${label}`, "u"));
  const row = page
    .getByRole("list", { name: "Quizzes list" })
    .getByRole("button", { name: title, exact: true });
  await row.click({ timeout: 90_000 });
  await expect(page).toHaveURL(/\/quizzes\/[^/?]+\?/u);
  const quizId = new URL(page.url()).pathname.split("/").at(-1)!;

  const status = async () =>
    (
      (await (await page.request.get(`${API}/quizzes/${quizId}`)).json()) as {
        data: { status: string };
      }
    ).data.status;
  // The panel has slid in and filled.
  await expect(page.getByRole("tab", { name: "Details" })).toBeInViewport({
    ratio: 1,
  });
  await page
    .getByRole("button", { name: "Status: Published. Change" })
    .first()
    .click();
  await page.getByText("Only the team sees it").click();
  await expect.poll(status).toBe("draft");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(status).toBe("published");

  await page.getByRole("tab", { name: /Students/u }).click();
  await page.locator("[data-student]").first().click();
  await expect(page).toHaveURL(/student=/u);
  const here = page.url();
  await page.reload();
  const studentName = page.getByRole("heading", { level: 3 }).first();
  await expect(studentName).toBeVisible({ timeout: 90_000 });
  await expect(page).toHaveURL(here);
  await expect(search).toHaveValue(label);

  // One Back closes the quiz and leaves the searched list.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/quizzes\\?q=${label}$`, "u"));
  await expect(search).toHaveValue(label);

  await page.getByRole("button", { name: "Create quiz" }).click();
  await expect(page).toHaveURL(/\/quizzes\/create/u);
  await page.locator("#new-quiz-course").click();
  await page.getByRole("menu").getByText(course.title).click();
  await page.locator("#new-quiz-lesson").click();
  // Lesson 1 has the quiz, so the first one offered is lesson 2.
  await page.getByRole("menu").getByRole("menuitem").first().click();
  await page.getByRole("textbox", { name: "Title" }).fill(`Scope ${label}`);
  await page
    .locator("form")
    .getByRole("button", { name: "Write the questions" })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/lessons/${course.lessons[1]!.id}\\?part=quiz`, "u"),
  );
  await expect(page.getByRole("textbox", { name: "Quiz title" })).toHaveValue(
    `Scope ${label}`,
    { timeout: 90_000 },
  );
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/quizzes\\?q=${label}$`, "u"));
});

test("another order moves the quizzes on the screen", async ({
  page,
  academy,
}) => {
  const label = `order${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  const questions = [
    {
      questionType: "single_choice",
      prompt: "2 + 2 = ?",
      points: 1,
      options: [
        { text: "4", isCorrect: true },
        { text: "5", isCorrect: false },
      ],
    },
  ];
  // Newest first and by name give opposite orders.
  await academy.createQuiz(course, 1, { title: `Alpha ${label}`, questions });
  await academy.createQuiz(course, 2, { title: `Zulu ${label}`, questions });
  await academy.signInAsAdmin();
  await page.goto(`/quizzes?q=${label}`);
  const rows = page
    .getByRole("list", { name: "Quizzes list" })
    .getByRole("button", { name: new RegExp(`^(Alpha|Zulu) ${label}$`, "u") });
  await expect(rows.first()).toHaveAccessibleName(`Zulu ${label}`, {
    timeout: 90_000,
  });
  await page.getByRole("button", { name: /^Order:/u }).click();
  await page.getByRole("radiogroup").getByText("Name (A-Z)").click();
  await expect(page).toHaveURL(/[?&]sort=name/u);
  await expect(rows.first()).toHaveAccessibleName(`Alpha ${label}`);
});
