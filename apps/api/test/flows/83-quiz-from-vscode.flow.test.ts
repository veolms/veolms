/**
 * The learner quiz routes take the VS Code extension's token as well as the
 * website's session: start, answer, submit and read the result, and pick up
 * an attempt begun on the website. Staff quiz routes stay closed to the
 * token, a locked lesson's quiz is still refused, and no sign-in is refused.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  LearnerQuizAttempt,
  Quiz,
  QuizAssignment,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { bearer, editorTokenFor } from "./setup/flow-labs.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

function failure(response: { status: number; body: unknown }) {
  return `answered ${response.status}: ${JSON.stringify(response.body)}`;
}

/** A published one-question quiz attached to the course's second lesson. */
async function quizOnLesson(pricing: "free" | "paid") {
  const course = await createCourse(flow, {
    pricing,
    lessons: [{ preview: true }, { video: "none" }, {}],
  });
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "quiz" })
    .where("id", "=", course.lessons[1]!.id)
    .execute();
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: "From VS Code",
    questions: [
      {
        questionType: "single_choice",
        prompt: "2 + 2 = ?",
        points: 1,
        options: [
          { text: "4", isCorrect: true },
          { text: "5", isCorrect: false },
        ],
      },
    ],
  });
  assert.equal(created.status, 201, failure(created));
  const published = await admin.post<Quiz>(
    `/v1/quizzes/${created.body.data!.id}/publish`,
    {},
  );
  assert.equal(published.status, 200, failure(published));
  const version = published.body
    .data!.versions.filter((v) => v.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0]!;
  const assigned = await admin.post<QuizAssignment>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    { quizVersionId: version.id, maxAttempts: 3 },
  );
  assert.equal(assigned.status, 201, failure(assigned));
  return { course, assignmentId: assigned.body.data!.id };
}

type QuizCourse = Awaited<ReturnType<typeof quizOnLesson>>["course"];

/** An enrolled learner: the website client, and the extension's token. */
async function learnerWithToken(
  courses: QuizCourse | QuizCourse[],
  name: string,
) {
  const { client } = await signedUpLearner(flow, name);
  for (const course of [courses].flat()) {
    const enrolled = await enrollForFree(client, course);
    assert.equal(enrolled.status, 200, failure(enrolled));
  }
  const { editor, token } = await editorTokenFor(flow, client);
  const headers = bearer(token);
  const asEditor = {
    get: <T>(url: string) => editor.request<T>("GET", url, undefined, headers),
    post: <T>(url: string, payload: unknown = {}) =>
      editor.request<T>("POST", url, payload, headers),
    put: <T>(url: string, payload: unknown) =>
      editor.request<T>("PUT", url, payload, headers),
  };
  return { client, asEditor };
}

const startPath = (assignmentId: string) =>
  `/v1/quiz-assignments/${assignmentId}/attempts`;

await test("the extension's token starts, answers, submits and reads a lesson quiz", async () => {
  const { course, assignmentId } = await quizOnLesson("free");
  const { asEditor } = await learnerWithToken(course, "vscodequiz");

  const started = await asEditor.post<LearnerQuizAttempt>(
    startPath(assignmentId),
  );
  assert.ok(started.status === 200 || started.status === 201, failure(started));
  const attempt = started.body.data!;
  assert.equal(attempt.questions.length, 1);
  assert.ok(
    !JSON.stringify(attempt.questions).includes("isCorrect"),
    "answer keys are not sent before submit",
  );

  const question = attempt.questions[0]!;
  const right = question.options.find((o) => o.text === "4")!;
  const saved = await asEditor.put<{ saved: boolean }>(
    `/v1/quiz-attempts/${attempt.id}/answers`,
    {
      answers: [
        {
          questionId: question.id,
          responseValue: { selectedOptionIds: [right.id] },
        },
      ],
    },
  );
  assert.equal(saved.status, 200, failure(saved));
  assert.equal(saved.body.data!.saved, true);

  const submitted = await asEditor.post<{ passed: boolean }>(
    `/v1/quiz-attempts/${attempt.id}/submit`,
  );
  assert.equal(submitted.status, 200, failure(submitted));
  assert.equal(submitted.body.data!.passed, true);

  const result = await asEditor.get<{ attemptId: string }>(
    `/v1/quiz-attempts/${attempt.id}/result`,
  );
  assert.equal(result.status, 200, failure(result));
  assert.equal(result.body.data!.attemptId, attempt.id);

  const history = await asEditor.get<
    { id: string; assignmentId: string; passed: boolean }[]
  >("/v1/me/quizzes/history");
  assert.equal(history.status, 200, failure(history));
  const entry = history.body.data!.find((row) => row.id === attempt.id);
  assert.equal(
    entry?.assignmentId,
    assignmentId,
    "the past attempt says which quiz it belongs to",
  );
  assert.equal(entry?.passed, true);
  const forCourse = await asEditor.get(
    `/v1/courses/${course.id}/quiz-assignments`,
  );
  assert.equal(forCourse.status, 200, failure(forCourse));
});

await test("the history can be limited to one quiz's attempts", async () => {
  const a = await quizOnLesson("free");
  const b = await quizOnLesson("free");
  const { asEditor } = await learnerWithToken(
    [a.course, b.course],
    "vscodehistory",
  );
  const other = await learnerWithToken(a.course, "vscodehistoryother");

  const attempt = async (who: typeof asEditor, assignmentId: string) => {
    const started = await who.post<LearnerQuizAttempt>(startPath(assignmentId));
    assert.ok(
      started.status === 200 || started.status === 201,
      failure(started),
    );
    return started.body.data!.id;
  };
  const first = await attempt(asEditor, a.assignmentId);
  const submitted = await asEditor.post(`/v1/quiz-attempts/${first}/submit`, {
    allowIncomplete: true,
  });
  assert.equal(submitted.status, 200, failure(submitted));
  const second = await attempt(asEditor, a.assignmentId);
  const onB = await attempt(asEditor, b.assignmentId);
  const strangers = await attempt(other.asEditor, a.assignmentId);

  const ids = async (who: typeof asEditor, query = "") => {
    const response = await who.get<{ id: string }[]>(
      `/v1/me/quizzes/history${query}`,
    );
    assert.equal(response.status, 200, failure(response));
    return response.body.data!.map((row) => row.id).sort();
  };
  assert.deepEqual(
    await ids(asEditor),
    [first, second, onB].sort(),
    "without the filter the list is the learner's own, every quiz",
  );
  assert.deepEqual(
    await ids(asEditor, `?assignmentId=${a.assignmentId}`),
    [first, second].sort(),
    "with the filter only that quiz's attempts, none of another learner's",
  );
  assert.deepEqual(await ids(asEditor, `?assignmentId=${b.assignmentId}`), [
    onB,
  ]);
  assert.deepEqual(
    await ids(other.asEditor, `?assignmentId=${b.assignmentId}`),
    [],
    "a quiz this learner never took is an empty list",
  );
  assert.deepEqual(
    await ids(other.asEditor, `?assignmentId=${a.assignmentId}`),
    [strangers],
  );
  assert.deepEqual(
    await ids(asEditor, "?assignmentId=00000000-0000-4000-8000-000000000000"),
    [],
    "an unknown quiz is an empty list",
  );
  const bad = await asEditor.get("/v1/me/quizzes/history?assignmentId=nope");
  assert.equal(bad.status, 400, failure(bad));
});

await test("the extension's token resumes the attempt started on the website", async () => {
  const { course, assignmentId } = await quizOnLesson("free");
  const { client, asEditor } = await learnerWithToken(course, "vscoderesume");

  const started = await client.post<LearnerQuizAttempt>(
    startPath(assignmentId),
    {},
  );
  assert.ok(started.status === 200 || started.status === 201, failure(started));
  const attempt = started.body.data!;
  const question = attempt.questions[0]!;
  const picked = question.options[0]!;
  const saved = await client.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
    answers: [
      {
        questionId: question.id,
        responseValue: { selectedOptionIds: [picked.id] },
      },
    ],
  });
  assert.equal(saved.status, 200, failure(saved));

  const mine = await asEditor.get<{
    assignments: { id: string; activeAttemptId: string | null }[];
  }>("/v1/me/quizzes");
  assert.equal(mine.status, 200, failure(mine));
  const listed = mine.body.data!.assignments.find((a) => a.id === assignmentId);
  assert.equal(listed?.activeAttemptId, attempt.id);

  const reread = await asEditor.get<LearnerQuizAttempt>(
    `/v1/quiz-attempts/${attempt.id}`,
  );
  assert.equal(reread.status, 200, failure(reread));
  assert.equal(reread.body.data!.id, attempt.id);
  assert.deepEqual(
    reread.body.data!.answers[question.id],
    { selectedOptionIds: [picked.id] },
    "the answer saved on the website is there",
  );
});

await test("the extension's token cannot reach staff quiz routes", async () => {
  const { course, assignmentId } = await quizOnLesson("free");
  const { asEditor } = await learnerWithToken(course, "vscodestaff");

  const create = await asEditor.post("/v1/quizzes", { title: "Sneaky" });
  assert.ok([401, 403].includes(create.status), failure(create));
  const analytics = await asEditor.get(
    `/v1/quiz-assignments/${assignmentId}/analytics`,
  );
  assert.ok([401, 403].includes(analytics.status), failure(analytics));
});

await test("a locked lesson's quiz is still refused with the token", async () => {
  const { assignmentId } = await quizOnLesson("paid");
  const { client } = await signedUpLearner(flow, "vscodelocked");
  const { editor, token } = await editorTokenFor(flow, client);
  const withSession = await client.post(startPath(assignmentId), {});
  assert.ok(
    withSession.status === 402 || withSession.status === 403,
    failure(withSession),
  );
  const withToken = await editor.request(
    "POST",
    startPath(assignmentId),
    {},
    bearer(token),
  );
  assert.equal(withToken.status, withSession.status, failure(withToken));
});

await test("no token and no session is refused", async () => {
  const { assignmentId } = await quizOnLesson("free");
  const nobody = await flow.visitor().post(startPath(assignmentId), {});
  assert.equal(nobody.status, 401, failure(nobody));
});

await flow.close();
