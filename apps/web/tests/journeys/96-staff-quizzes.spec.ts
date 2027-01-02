/**
 * The staff Quizzes page: find a quiz, open it, change who can see it, open a
 * student, start a new quiz, and come back to the same place after a reload
 * and Back.
 */
import { API } from "./support/chatFiles";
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
  // The address changes just before the student shows, and the step for Back
  // comes with the student: go on once they are there, as a person would.
  const studentName = page.getByRole("heading", { level: 3 }).first();
  await expect(studentName).toBeVisible();
  const here = page.url();
  await page.reload();
  await expect(studentName).toBeVisible({ timeout: 90_000 });
  await expect(page).toHaveURL(here);
  await expect(search).toHaveValue(label);

  // Escape and Back go to the quiz's students; one more Back closes it, on
  // the searched list.
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/tab=students/u);
  await expect(page).not.toHaveURL(/student=/u);
  const studentButton = page.getByRole("button", { name: learner.displayName });
  await studentButton.click();
  await expect(page).toHaveURL(/student=/u);
  await expect(studentName).toBeVisible();
  await page.goBack();
  await expect(studentButton).toBeVisible();
  await expect(page).toHaveURL(/tab=students/u);
  await expect(page).not.toHaveURL(/student=/u);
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
  // The editor's own Back returns to the list as it was filtered.
  await page.getByRole("link", { name: "Back to Quizzes" }).click();
  await expect(page).toHaveURL(new RegExp(`/quizzes\\?q=${label}$`, "u"));
});

test("another order moves the quizzes on the screen", async ({
  page,
  academy,
}) => {
  const label = `order${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  // Newest first and by name give opposite orders.
  await academy.createQuiz(course, 1, {
    title: `Alpha ${label}`,
    questions: oneQuestion,
  });
  await academy.createQuiz(course, 2, {
    title: `Zulu ${label}`,
    questions: oneQuestion,
  });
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
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page).toHaveURL(/[?&]sort=name/u);
  await expect(rows.first()).toHaveAccessibleName(`Alpha ${label}`);
});

test("enrolled learners are listed before anyone tries, and a retake keeps the best score", async ({
  page,
  academy,
}) => {
  const label = `take${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  const learner = await academy.createLearner(label);
  await academy.giveCourse(learner, course);
  const quiz = await academy.createQuiz(course, 1, {
    title: `Sums ${label}`,
    maxAttempts: 2,
    questions: oneQuestion,
  });
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`/quizzes/${quiz.quizId}?tab=students`);
  // Nobody has tried: the learner is there all the same.
  await expect(page.locator("[data-student]")).toHaveCount(1, {
    timeout: 90_000,
  });

  await page.context().clearCookies();
  await academy.signInAs(learner);
  const start = async () =>
    (
      (await (
        await page.request.post(
          `${API}/quiz-assignments/${quiz.assignmentId}/attempts`,
          { data: {} },
        )
      ).json()) as {
        data: {
          id: string;
          questions: {
            id: string;
            options: { id: string; text: string }[];
          }[];
        };
      }
    ).data;
  const first = await start();
  const question = first.questions[0]!;
  await page.request.put(`${API}/quiz-attempts/${first.id}/answers`, {
    data: {
      answers: [
        {
          questionId: question.id,
          responseValue: {
            selectedOptionIds: [
              question.options.find((option) => option.text === "4")!.id,
            ],
          },
        },
      ],
    },
  });
  await page.request.post(`${API}/quiz-attempts/${first.id}/submit`, {
    data: {},
  });
  // They start again, so their latest attempt has no result yet.
  await start();

  await page.context().clearCookies();
  await academy.signInAsAdmin();
  await page.goto(`/quizzes/${quiz.quizId}?tab=analytics`);
  await expect(page.getByText("Highest")).toBeVisible({ timeout: 90_000 });
  await page.getByRole("tab", { name: /Students/u }).click();
  await page.locator("[data-student]").first().click();
  await expect(page.getByText("Best", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Best", { exact: true }).locator(".."),
  ).toContainText("100%");
});

test("a quiz is deleted and brought back also when its course links cannot be read", async ({
  page,
  academy,
}) => {
  const label = `gone${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  const quiz = await academy.createQuiz(course, 1, {
    title: `Leaving ${label}`,
    questions: oneQuestion,
  });
  await academy.signInAsAdmin();
  // As for a quiz's owner who does not run one of its courses.
  await page.route(`**/courses/${course.id}/quiz-assignments*`, (route) =>
    route.fulfill({ status: 403, json: { success: false } }),
  );
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`/quizzes/${quiz.quizId}`);
  await page
    .getByRole("button", { name: "More for this quiz" })
    .click({ timeout: 90_000 });
  await page.getByRole("menuitem", { name: "Delete quiz" }).click();
  await expect(page.getByText("Undo does not bring")).toBeVisible();
  await page.getByRole("button", { name: "Delete quiz" }).click();
  const links = async () =>
    (
      (await (
        await page.request.get(`${API}/quizzes/overview?quizId=${quiz.quizId}`)
      ).json()) as { data: { quizzes: { lessons: unknown[] }[] } }
    ).data.quizzes.map((row) => row.lessons.length);
  await expect.poll(links).toEqual([]);
  // The first Undo is refused: it is still there to press again.
  await page.route(
    `**/quizzes/${quiz.quizId}/restore`,
    (route) => route.fulfill({ status: 500, json: { success: false } }),
    { times: 1 },
  );
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const refused = page.waitForResponse("**/restore");
  await undo.click();
  await refused;
  await undo.click();
  await expect.poll(links).toEqual([1]);
  // The keyboard is never left nowhere: it is on the quiz that came back.
  await expect(
    page.getByRole("button", { name: `Leaving ${label}`, exact: true }),
  ).toBeFocused();
});

test("Undo says so when the quiz's lesson has another quiz by then", async ({
  page,
  academy,
}) => {
  const label = `taken${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  const quiz = await academy.createQuiz(course, 1, {
    title: `Leaving ${label}`,
    questions: oneQuestion,
  });
  // Another quiz of its own, for the keyboard to move on to.
  await academy.createQuiz(course, 2, {
    title: `Staying ${label}`,
    questions: oneQuestion,
  });
  await academy.signInAsAdmin();
  await page.goto(`/quizzes/${quiz.quizId}`);
  await page
    .getByRole("button", { name: "More for this quiz" })
    .click({ timeout: 90_000 });
  await page.getByRole("menuitem", { name: "Delete quiz" }).click();
  await page.getByRole("button", { name: "Delete quiz" }).click();
  // The keyboard moves on to another quiz of the list.
  await expect(
    page.getByRole("list", { name: "Quizzes list" }).locator("button:focus"),
  ).toHaveCount(1);
  // Someone else puts a quiz on that lesson before the Undo arrives.
  await page.route(`**/quizzes/${quiz.quizId}/restore`, async (route) => {
    await academy.createQuiz(course, 1, {
      title: `Newcomer ${label}`,
      questions: oneQuestion,
    });
    await route.continue();
  });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.getByText("The quiz is back, but not on its old lesson."),
  ).toBeVisible({ timeout: 90_000 });
});

test("on a phone, Back from the editor of a new quiz does not open the form again", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/quizzes");
  await page
    .getByRole("button", { name: "Create quiz" })
    .click({ timeout: 90_000 });
  await page.locator("#new-quiz-course").click();
  await page.getByRole("menu").getByText(course.title).click();
  await page.locator("#new-quiz-lesson").click();
  await page.getByRole("menu").getByRole("menuitem").first().click();
  await page.getByRole("textbox", { name: "Title" }).fill("Phone quiz");
  await page
    .locator("form")
    .getByRole("button", { name: "Write the questions" })
    .click();
  await expect(page.getByRole("textbox", { name: "Quiz title" })).toBeVisible({
    timeout: 90_000,
  });
  await page.goBack();
  await expect(page).toHaveURL(/\/quizzes$/u);
  await expect(page.locator("#new-quiz-course")).toHaveCount(0);
});

test("Analytics takes a lesson whose results can be read, whatever Details chose", async ({
  page,
  academy,
}) => {
  const label = `read${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  const other = await academy.createCourse({ title: `Other ${label}` });
  const quiz = await academy.createQuiz(course, 1, {
    title: `Twice ${label}`,
    questions: oneQuestion,
  });
  await academy.signInAsAdmin();
  const saved = (await (
    await page.request.get(`${API}/quizzes/${quiz.quizId}`)
  ).json()) as {
    data: { versions: { id: string; publishedAt: string | null }[] };
  };
  const attached = await page.request.post(
    `${API}/courses/${other.id}/lessons/${other.lessons[0]!.id}/quiz-assignment`,
    {
      data: {
        quizVersionId: saved.data.versions.find((v) => v.publishedAt)!.id,
      },
    },
  );
  expect(attached.ok(), await attached.text()).toBe(true);
  // As for someone who may read the results of one of the two only.
  await page.route("**/quizzes/overview*", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      data: {
        quizzes: {
          lessons: { assignmentId: string; resultsVisible: boolean }[];
        }[];
      };
    };
    for (const row of body.data.quizzes)
      for (const lesson of row.lessons)
        if (lesson.assignmentId === quiz.assignmentId)
          lesson.resultsVisible = false;
    await route.fulfill({ response, json: body });
  });
  await page.route(
    `**/quiz-assignments/${quiz.assignmentId}/analytics`,
    (route) => route.fulfill({ status: 403, json: { success: false } }),
  );
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(
    `/quizzes/${quiz.quizId}?tab=analytics&lesson=${quiz.assignmentId}`,
  );
  await expect(page.getByText("Nobody has taken it yet.")).toBeVisible({
    timeout: 90_000,
  });
});

test("the students found in a quiz are still the ones shown after a reload and after one of them", async ({
  page,
  academy,
}) => {
  const label = `found${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  for (const name of ["ana", "bela"])
    await academy.giveCourse(await academy.createLearner(name + label), course);
  const quiz = await academy.createQuiz(course, 1, {
    title: `Sums ${label}`,
    questions: oneQuestion,
  });
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/quizzes/${quiz.quizId}?tab=students`);
  const students = page.getByRole("button", {
    name: new RegExp(`(ana|bela)${label}`, "u"),
  });
  await expect(students).toHaveCount(2, { timeout: 90_000 });
  const box = page.getByRole("searchbox", { name: /^Search students/u });
  await box.fill(`ana${label}`);
  await expect(students).toHaveCount(1);
  await expect(page).toHaveURL(/find=/u);
  await page.reload();
  await expect(students).toHaveCount(1, { timeout: 90_000 });
  await students.first().click();
  await expect(page).toHaveURL(/student=/u);
  await page.goBack();
  await expect(students).toHaveCount(1);
  await expect(box).toHaveValue(`ana${label}`);
  // Beside a student, Escape in the page's own search only leaves that box.
  await page.setViewportSize({ width: 1440, height: 900 });
  await students.first().click();
  await expect(page).toHaveURL(/student=/u);
  const search = page.getByRole("searchbox", { name: "Search quizzes" });
  await search.focus();
  await page.keyboard.press("Escape");
  await expect(search).not.toBeFocused();
  await expect(page).toHaveURL(/student=/u);

  // Eight show at first. Stepping on to the ninth and going back shows it too.
  for (let more = 0; more < 7; more += 1)
    await academy.giveCourse(
      await academy.createLearner(`m${more}${label}`),
      course,
    );
  await page.goto(`/quizzes/${quiz.quizId}?tab=students`);
  const listed = page.locator("[data-student]");
  await expect(listed).toHaveCount(8, { timeout: 90_000 });
  await listed.nth(7).click();
  await page.getByRole("button", { name: /^Next student/u }).click();
  await expect(page.getByText("9 of 9")).toBeVisible();
  await page.goBack();
  await expect(listed.nth(8)).toBeFocused();
});

test("a new quiz says why there is no course to choose, tries again, and finds one by name", async ({
  page,
  academy,
}) => {
  const label = `pick${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  // The search box is there for a longer list.
  for (let more = 0; more < 8; more += 1)
    await academy.createCourse({ title: `Other ${more} ${label}` });
  await academy.signInAsAdmin();
  let refuse = true;
  await page.route(/\/v1\/courses(\/mine)?(\?|$)/u, (route) =>
    refuse
      ? route.fulfill({
          status: 500,
          json: { success: false, error: { message: "Not now" } },
        })
      : route.fallback(),
  );
  await page.goto("/quizzes/create");
  const picker = page.getByRole("button", { name: "Course", exact: true });
  await picker.click({ timeout: 90_000 });
  const menu = page.getByRole("menu");
  await expect(menu.getByText("The courses could not be loaded.")).toBeVisible({
    timeout: 30_000,
  });
  refuse = false;
  await menu.getByRole("menuitem", { name: "Try again" }).click();
  await menu.getByRole("textbox", { name: "Find a course" }).fill(course.title);
  await expect(menu.getByRole("menuitem")).toHaveCount(1);
  await menu.getByRole("menuitem").click();
  await expect(picker).toContainText(course.title);
});

for (const [device, width, height] of [
  ["a phone", 390, 844],
  ["a laptop", 1600, 1000],
] as const) {
  test(`on ${device}, a quiz with a student open steps, opens another quiz and closes without coming back`, async ({
    page,
    academy,
  }) => {
    // Many ways in and out, each from a fresh page.
    test.setTimeout(240_000);
    const label = `step${Date.now().toString(36)}`;
    const course = await academy.createCourse({ title: `Course ${label}` });
    for (const name of ["ana", "bela", "cara"])
      await academy.giveCourse(
        await academy.createLearner(name + label),
        course,
      );
    const [first, second] = [
      await academy.createQuiz(course, 1, {
        title: `First ${label}`,
        questions: oneQuestion,
      }),
      await academy.createQuiz(course, 2, {
        title: `Second ${label}`,
        questions: oneQuestion,
      }),
    ];
    await academy.signInAsAdmin();
    await page.setViewportSize({ width, height });
    const student = page
      .getByRole("button", { name: new RegExp(`(ana|bela|cara)${label}`, "u") })
      .first();
    const list = new RegExp(`/quizzes\\?q=${label}$`, "u");
    const openFirst = async () => {
      await page.goto("/courses");
      await page.goto(`/quizzes?q=${label}`);
      await page
        .getByRole("list", { name: "Quizzes list" })
        .getByRole("button", { name: `First ${label}`, exact: true })
        .click({ timeout: 90_000 });
      await page.getByRole("tab", { name: /Students/u }).click();
      await student.click();
      await expect(page).toHaveURL(/student=/u);
    };
    const close = () =>
      page.getByRole("button", { name: "Close panel" }).click();

    await test.step("two students on, Back goes to the students", async () => {
      await openFirst();
      for (const place of ["2 of 3", "3 of 3"]) {
        await page.getByRole("button", { name: /^Next student/u }).click();
        await expect(page.getByText(place)).toBeVisible();
      }
      await page.goBack();
      await expect(student).toBeVisible();
      await expect(page).toHaveURL(new RegExp(first.quizId, "u"));
      await expect(page).not.toHaveURL(/student=/u);
    });

    await test.step("another quiz of the student, closed: Back leaves the list", async () => {
      await openFirst();
      await page
        .getByRole("complementary")
        .or(page.getByRole("dialog"))
        .getByRole("button", { name: `Second ${label}` })
        .click();
      await expect(page).toHaveURL(new RegExp(second.quizId, "u"));
      await expect(page).toHaveURL(/student=/u);
      await close();
      await expect(page).toHaveURL(list);
      await page.goBack();
      await expect(page).not.toHaveURL(/\/quizzes\//u);
    });

    if (width > 1000)
      await test.step("another row, or Create quiz, over the student: the same", async () => {
        for (const [button, opens] of [
          [`Second ${label}`, new RegExp(second.quizId, "u")],
          ["Create quiz", /\/quizzes\/create/u],
        ] as const) {
          await openFirst();
          await page
            .getByRole("main")
            .getByRole("button", { name: button, exact: true })
            .first()
            .click();
          await expect(page).toHaveURL(opens);
          await close();
          await expect(page).toHaveURL(list);
          await page.goBack();
          await expect(page).not.toHaveURL(/\/quizzes\//u);
        }
      });

    await test.step("opened by a link, closed: Back does not open it again", async () => {
      await openFirst();
      const link = page.url();
      await page.goto("/courses");
      await page.goto(link);
      await expect(page.getByRole("heading", { level: 3 }).first()).toBeVisible(
        { timeout: 90_000 },
      );
      await close();
      await expect(page).toHaveURL(list);
      await page.goBack();
      await expect(page).not.toHaveURL(/\/quizzes\//u);
    });

    if (width > 1000)
      await test.step("a search just typed does not go on to the next quiz", async () => {
        await page.goto(`/quizzes?q=${label}`);
        const open = (name: string) =>
          page
            .getByRole("list", { name: "Quizzes list" })
            .getByRole("button", { name: `${name} ${label}`, exact: true });
        await open("First").click({ timeout: 90_000 });
        await page.getByRole("tab", { name: /Students/u }).click();
        const box = page.getByRole("searchbox", { name: /^Search students/u });
        await box.fill("ana");
        await open("Second").click();
        await expect(page).toHaveURL(new RegExp(second.quizId, "u"));
        await expect(box).toHaveValue("");
        await expect(page).not.toHaveURL(/find=/u);
      });
  });
}

test("someone who may not make a course is not sent to make one from a new quiz", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const writer = await academy.createLearner("quizwriter");
  const role = await page.request.post(`${API}/team/roles`, {
    data: {
      name: `Quizzes of ${writer.username}`,
      permissions: ["quiz.read", "quiz.create"],
    },
  });
  expect(role.ok(), await role.text()).toBe(true);
  const given = await page.request.put(
    `${API}/team/members/${writer.userId}/roles`,
    { data: { roleIds: [(await role.json()).data.id] } },
  );
  expect(given.ok(), await given.text()).toBe(true);

  await academy.signInAs(writer);
  // An academy with no course yet: other tests leave theirs behind.
  await page.route(/\/v1\/courses\/mine(\?|$)/u, (route) =>
    route.fulfill({ json: { success: true, data: { courses: [] } } }),
  );
  await page.goto("/");
  await page
    .getByRole("button", { name: /Open profile menu/u })
    .click({ timeout: 90_000 });
  await page.getByRole("menuitemradio", { name: "Team" }).click();
  await page
    .getByRole("complementary", { name: "Creator navigation" })
    .getByRole("link", { name: "Quizzes", exact: true })
    .click();
  await page.getByRole("button", { name: "Create quiz" }).click();
  await page
    .getByRole("button", { name: "Course", exact: true })
    .click({ timeout: 90_000 });
  const menu = page.getByRole("menu");
  await expect(menu.getByText("You have no course yet.")).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: "Create a course" }),
  ).toHaveCount(0);
});

test("turning a phone with a quiz's student open keeps Back and Escape going to the students", async ({
  page,
  academy,
}) => {
  const label = `turn${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  const learner = await academy.createLearner(label);
  await academy.giveCourse(learner, course);
  const quiz = await academy.createQuiz(course, 1, {
    title: `Turned ${label}`,
    questions: oneQuestion,
  });
  await academy.signInAsAdmin();
  const upright = { width: 390, height: 844 };
  const sideways = { width: 844, height: 390 };
  const student = page.getByRole("button", { name: learner.displayName });
  const studentName = page
    .getByRole("dialog")
    .getByRole("heading", { name: learner.displayName });

  for (const [from, to] of [
    [upright, sideways],
    [sideways, upright],
  ] as const)
    for (const way of ["Back", "Escape"]) {
      await page.setViewportSize(from);
      await page.goto("/courses");
      await page.goto(`/quizzes?q=${label}`);
      await page
        .getByRole("list", { name: "Quizzes list" })
        .getByRole("button", { name: `Turned ${label}`, exact: true })
        .click({ timeout: 90_000 });
      await page.getByRole("tab", { name: /Students/u }).click();
      await student.click();
      await expect(studentName).toBeVisible();

      await page.setViewportSize(to);
      await expect(studentName).toBeVisible();
      if (way === "Back") await page.goBack();
      else await page.keyboard.press("Escape");
      await expect(student).toBeVisible();
      await expect(page).toHaveURL(new RegExp(quiz.quizId, "u"));
      await expect(page).not.toHaveURL(/student=/u);

      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/quizzes\\?q=${label}$`, "u"));
      await page.goBack();
      await expect(page).toHaveURL(/\/courses/u);
    }
});

test("a status change pressed twice on a slow connection is sent once", async ({
  page,
  academy,
}) => {
  const label = `twice${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  await academy.createQuiz(course, 1, {
    title: `Slow ${label}`,
    questions: oneQuestion,
  });
  await academy.signInAsAdmin();
  await page.goto(`/quizzes?q=${label}`);
  let sent = 0;
  await page.route("**/quizzes/*/status", async (route) => {
    sent += 1;
    await new Promise((done) => setTimeout(done, 3000));
    await route.continue();
  });
  const pick = async () => {
    await page
      .getByRole("button", { name: "Status: Published. Change" })
      .click({ timeout: 90_000 });
    await page.getByText("Only the team sees it", { exact: true }).click();
  };
  await pick();
  await pick();
  await expect(
    page.getByRole("button", { name: "Status: Draft. Change" }),
  ).toBeVisible({ timeout: 90_000 });
  expect(sent).toBe(1);
});

/** Holds an answer back until the test lets it go. */
function gate() {
  let open = () => {};
  const passed = new Promise<void>((done) => (open = done));
  return { open, passed };
}

for (const change of ["a status change", "the Undo of a status change"])
  test(`Delete confirmed while ${change} is still on its way is sent after it`, async ({
    page,
    academy,
  }) => {
    const label = `after${Date.now().toString(36)}`;
    const course = await academy.createCourse({ title: `Course ${label}` });
    const quiz = await academy.createQuiz(course, 1, {
      title: `Going ${label}`,
      questions: oneQuestion,
    });
    await academy.signInAsAdmin();
    // Searched, so that the list has no other quiz's status button.
    await page.goto(`/quizzes/${quiz.quizId}?q=${label}`);
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET" && request.url().includes(quiz.quizId))
        sent.push(request.method());
    });
    const held = gate();
    const hold = () =>
      page.route("**/quizzes/*/status", async (route) => {
        await held.passed;
        await route.continue();
      });
    const draft = async () => {
      await page
        .getByRole("button", { name: "Status: Published. Change" })
        .first()
        .click({ timeout: 90_000 });
      await page.getByText("Only the team sees it", { exact: true }).click();
    };
    if (change === "a status change") {
      await hold();
      await draft();
    } else {
      await draft();
      await expect(page.getByText("Now a draft.")).toBeVisible();
      await hold();
      await page.getByRole("button", { name: "Undo", exact: true }).click();
    }
    await page.getByRole("button", { name: "More for this quiz" }).click();
    await page.getByRole("menuitem", { name: "Delete quiz" }).click();
    await page.getByRole("button", { name: "Delete quiz" }).click();
    // Time enough for a delete that does not wait.
    await page.waitForTimeout(1000);
    expect(sent).not.toContain("DELETE");
    // Moved on while it waits: the keyboard stays there.
    const filter = page.getByRole("button", {
      name: /^(Status filter|Filters)/u,
    });
    await filter.focus();
    held.open();
    await expect(page.getByText("Quiz deleted.")).toBeVisible({
      timeout: 90_000,
    });
    expect(sent.at(-1)).toBe("DELETE");
    // No other row is left, and the search takes nothing from them.
    await page.waitForTimeout(1000);
    await expect(filter).toBeFocused();
  });

test("a late answer about one quiz does not take the Undo of another's delete", async ({
  page,
  academy,
}) => {
  const label = `late${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  const slow = await academy.createQuiz(course, 1, {
    title: `Slow ${label}`,
    questions: oneQuestion,
  });
  await academy.createQuiz(course, 2, {
    title: `Deleted ${label}`,
    questions: oneQuestion,
  });
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`/quizzes?q=${label}`);
  const held = gate();
  await page.route("**/quizzes/*/status", async (route) => {
    await held.passed;
    await route.continue();
  });
  const row = page.locator(`[data-quiz="${slow.quizId}"]`);
  await row
    .getByRole("button", { name: "Status: Published. Change" })
    .click({ timeout: 90_000 });
  await page.getByText("Only the team sees it", { exact: true }).click();
  await page
    .getByRole("list", { name: "Quizzes list" })
    .getByRole("button", { name: `Deleted ${label}`, exact: true })
    .click();
  await page.getByRole("button", { name: "More for this quiz" }).click();
  await page.getByRole("menuitem", { name: "Delete quiz" }).click();
  await page.getByRole("button", { name: "Delete quiz" }).click();
  await expect(page.getByText("Quiz deleted.")).toBeVisible();
  held.open();
  await expect(
    row.getByRole("button", { name: "Status: Draft. Change" }),
  ).toBeVisible();
  await expect(page.getByText("Quiz deleted.")).toBeVisible();
  // The late message has its turn afterwards.
  await expect(page.getByText("Now a draft.")).toBeVisible({ timeout: 20_000 });
});

test("a quiz opened while a delete is still on its way stays open", async ({
  page,
  academy,
}) => {
  const label = `stay${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  const leaving = await academy.createQuiz(course, 1, {
    title: `Leaving ${label}`,
    questions: oneQuestion,
  });
  const other = await academy.createQuiz(course, 2, {
    title: `Other ${label}`,
    questions: oneQuestion,
  });
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`/quizzes/${leaving.quizId}?q=${label}`);
  const held = gate();
  await page.route(`**/quizzes/${leaving.quizId}`, async (route) => {
    if (route.request().method() === "DELETE") await held.passed;
    await route.continue();
  });
  await page
    .getByRole("button", { name: "More for this quiz" })
    .click({ timeout: 90_000 });
  await page.getByRole("menuitem", { name: "Delete quiz" }).click();
  await page.getByRole("button", { name: "Delete quiz" }).click();
  await page
    .getByRole("list", { name: "Quizzes list" })
    .getByRole("button", { name: `Other ${label}`, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(other.quizId, "u"));
  held.open();
  await expect(page.getByText("Quiz deleted.")).toBeVisible();
  // Time enough for a panel that closes.
  await page.waitForTimeout(1000);
  await expect(page).toHaveURL(new RegExp(other.quizId, "u"));
});

test("a refused Undo is still said after a second quiz's Undo", async ({
  page,
  academy,
}) => {
  const label = `undos${Date.now().toString(36)}`;
  const course = await academy.createCourse({ title: `Course ${label}` });
  const first = await academy.createQuiz(course, 1, {
    title: `First ${label}`,
    questions: oneQuestion,
  });
  await academy.createQuiz(course, 2, {
    title: `Second ${label}`,
    questions: oneQuestion,
  });
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`/quizzes/${first.quizId}?q=${label}`);
  const held = gate();
  await page.route(`**/quizzes/${first.quizId}/restore`, async (route) => {
    await held.passed;
    await route.fulfill({
      status: 409,
      json: { success: false, error: { message: "Not this one" } },
    });
  });
  const rows = page.getByRole("list", { name: "Quizzes list" });
  const remove = async () => {
    await page.getByRole("button", { name: "More for this quiz" }).click();
    await page.getByRole("menuitem", { name: "Delete quiz" }).click();
    await page.getByRole("button", { name: "Delete quiz" }).click();
    await expect(page.getByText("Quiz deleted.")).toBeVisible();
  };
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await remove();
  await undo.click();
  const second = rows.getByRole("button", {
    name: `Second ${label}`,
    exact: true,
  });
  await second.click();
  await remove();
  await undo.click();
  await expect(second).toBeVisible();
  held.open();
  await expect(page.getByText("Not this one")).toBeVisible();
  // And it can be tried again.
  await expect(undo).toBeVisible();
});

test("a quiz on no lesson says nobody can take it, and a link to it keeps the keyboard's place", async ({
  page,
  academy,
}) => {
  const label = `alone${Date.now().toString(36)}`;
  await academy.signInAsAdmin();
  await page.goto("/quizzes");
  const made = await page.request.post(`${API}/quizzes/complete`, {
    data: { title: `Alone ${label}`, questions: oneQuestion },
  });
  const { id } = ((await made.json()) as { data: { id: string } }).data;
  await page.request.post(`${API}/quizzes/${id}/publish`, { data: {} });

  await page.goto(`/quizzes/${id}?q=${label}`);
  const change = page.getByRole("button", {
    name: "Status: Published. Change",
  });
  const panelClose = page.getByRole("button", { name: "Close panel" });
  await expect(panelClose).toBeVisible({ timeout: 90_000 });
  await change.last().click();
  await expect(page.getByText("No learner can take it yet")).toBeVisible();
  await expect(page.getByText("Learners can take it")).toHaveCount(0);
  await page.getByText("Only the team sees it").click();
  await page
    .getByRole("button", { name: "Status: Draft. Change" })
    .last()
    .click();
  await page.getByText("No learner can take it yet").click();
  await expect(
    page.getByText(
      "Published. It is on no lesson, so no learner can take it yet.",
    ),
  ).toBeVisible();

  // On a laptop, then on a phone.
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.reload();
    await expect(panelClose).toBeVisible({ timeout: 90_000 });
    await page.keyboard.press("Escape");
    await expect(panelClose).toHaveCount(0);
    await expect(
      page
        .getByRole("list", { name: "Quizzes list" })
        .getByRole("button", { name: `Alone ${label}`, exact: true }),
    ).toBeFocused();
    await page.goto(`/quizzes/${id}?q=${label}`);
  }

  // A broken link, also with a quotation mark in it.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const broken of ["abc", "%22"]) {
    await page.goto(`/quizzes/${broken}`);
    await expect(page.getByText("This quiz is not here any more")).toBeVisible({
      timeout: 90_000,
    });
  }
  const search = page.getByLabel("Search quizzes", { exact: true });
  await panelClose.click();
  await expect(page).toHaveURL(/\/quizzes$/);
  await expect(search).toBeFocused();

  // Closed while the list is still loading: the same, once it is there.
  let listMayCome = () => {};
  const held = new Promise<void>((resolve) => (listMayCome = resolve));
  await page.route("**/quizzes/overview*", async (route) => {
    // The open quiz is asked for at the same address, by its id.
    if (!route.request().url().includes("quizId=")) await held;
    await route.continue();
  });
  await page.goto("/quizzes/abc");
  await expect(page.getByText("This quiz is not here any more")).toBeVisible({
    timeout: 90_000,
  });
  await panelClose.click();
  await expect(page).toHaveURL(/\/quizzes$/);
  await expect(search).not.toBeFocused();
  listMayCome();
  await expect(search).toBeFocused();
  expect(errors.filter((message) => message.includes("selector"))).toEqual([]);
});
