/**
 * A quiz lesson is finished by the server (owner follow-up, 17 Dec 2026).
 * Passing the quiz writes the lesson's 100% itself, so a pass that arrives
 * after the learner left the page (late AI grading) still finishes the
 * lesson, and a lesson only counts for a pass on the quiz it holds now.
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
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";
import {
  setAiProviderForTests,
  AiProviderError,
} from "../../src/modules/ai/index.ts";
import type { AiProvider } from "../../src/modules/ai/index.ts";
import { createLessonProgressResetService } from "../../src/modules/learning-progress/lesson-progress-reset.service.ts";
import { createWrittenGradingForJobs } from "../../src/modules/quizzes/grading/written-grading.factory.ts";
import { scoreWaitingAttempts } from "../../src/modules/quizzes/grading/written-grading.worker.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

function failure(response: { status: number; body: unknown }) {
  return `answered ${response.status}: ${JSON.stringify(response.body)}`;
}

async function publishedQuiz(
  title: string,
  extraQuestions: object[] = [],
): Promise<{ quizId: string; versionId: string }> {
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title,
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
      ...extraQuestions,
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
  return { quizId: created.body.data!.id, versionId: version.id };
}

async function assignQuiz(
  course: FlowCourse,
  lessonIndex: number,
  versionId: string,
) {
  return await admin.post<QuizAssignment>(
    `/v1/courses/${course.id}/lessons/${course.lessons[lessonIndex]!.id}/quiz-assignment`,
    { quizVersionId: versionId, maxAttempts: 3 },
  );
}

async function startAttempt(client: FlowClient, assignmentId: string) {
  const started = await client.post<LearnerQuizAttempt>(
    `/v1/quiz-assignments/${assignmentId}/attempts`,
    {},
  );
  assert.ok(started.status === 200 || started.status === 201, failure(started));
  return started.body.data!;
}

function answerBody(attempt: LearnerQuizAttempt, right: boolean) {
  const choice = attempt.questions.find(
    (q) => q.questionType === "single_choice",
  )!;
  const option = choice.options.find((o) => (o.text === "4") === right)!;
  return {
    answers: [
      {
        questionId: choice.id,
        responseValue: { selectedOptionIds: [option.id] },
      },
    ],
  };
}

/** Starts, answers and hands in one attempt; returns its id. */
async function takeQuiz(
  client: FlowClient,
  assignmentId: string,
  right: boolean,
) {
  const attempt = await startAttempt(client, assignmentId);
  const saved = await client.put(
    `/v1/quiz-attempts/${attempt.id}/answers`,
    answerBody(attempt, right),
  );
  assert.equal(saved.status, 200, failure(saved));
  const submitted = await client.post(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, failure(submitted));
  return attempt.id;
}

/** A free course whose second lesson is a quiz lesson, as the editor leaves it. */
async function quizCourse() {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, { video: "none" }, {}],
  });
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "quiz" })
    .where("id", "=", course.lessons[1]!.id)
    .execute();
  return course;
}

async function learnerIn(course: FlowCourse, label: string) {
  const signedUp = await signedUpLearner(flow, label);
  const enrolled = await enrollForFree(signedUp.client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  return signedUp;
}

let jevReplies: ({ score: number; confidence: number } | Error)[] = [];

setAiProviderForTests((): AiProvider => ({
  async generateJson(request) {
    return {
      text: JSON.stringify({ answers: [] }),
      model: request.model,
      usage: {
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      ending: "complete",
    };
  },
  async score(request) {
    const next = jevReplies.shift() ?? { score: 4, confidence: 0.95 };
    if (next instanceof Error) throw next;
    return {
      ...next,
      model: request.model,
      usage: {
        inputTokens: 1,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    };
  },
}));

const progressOf = (userId: string, lessonId: string) =>
  flow.database
    .selectFrom("learning_progress")
    .select("progress_percent")
    .where("user_id", "=", userId)
    .where("lesson_id", "=", lessonId)
    .executeTakeFirst();

await test("passing a quiz finishes its lesson with no page reporting it", async () => {
  const course = await quizCourse();
  const { versionId } = await publishedQuiz("Completion quiz");
  const assigned = await assignQuiz(course, 1, versionId);
  assert.equal(assigned.status, 201, failure(assigned));
  const learner = await learnerIn(course, "qcpass");
  const failer = await learnerIn(course, "qcfail");
  const lessonId = course.lessons[1]!.id;

  await takeQuiz(failer.client, assigned.body.data!.id, false);
  assert.equal(
    await progressOf(failer.userId, lessonId),
    undefined,
    "a fail finishes nothing",
  );

  await takeQuiz(learner.client, assigned.body.data!.id, true);
  assert.equal(
    Number((await progressOf(learner.userId, lessonId))?.progress_percent),
    100,
    "the pass finished the lesson",
  );
  const events = await flow.database
    .selectFrom("outbox_events")
    .select("dedupe_key")
    .where(
      "dedupe_key",
      "=",
      `learning.lesson_completed:${learner.userId}:${lessonId}`,
    )
    .execute();
  assert.equal(events.length, 1, "the course is told the lesson is finished");
});

await test("a pass that arrives after the learner left finishes the lesson", async () => {
  const configured = await admin.patch("/v1/platform/ai-settings", {
    enabled: true,
    apiKey: "sk-ant-flow-test-key-000000007373",
    monthlyBudgetUsd: null,
  });
  assert.equal(configured.status, 200, failure(configured));
  const key = await admin.put("/v1/platform/ai-providers/typesafe", {
    apiKey: "ts-flow-test-key-00000000000007373",
  });
  assert.equal(key.status, 200, failure(key));
  const model = await admin.patch("/v1/platform/ai-settings", {
    gradingModel: "jev-1.14.0",
  });
  assert.equal(model.status, 200, failure(model));

  const course = await quizCourse();
  const { versionId } = await publishedQuiz("Late quiz", [
    {
      questionType: "short_answer",
      prompt: "How do you update a property of an existing object?",
      explanation: "Assign to it: obj.key = value.",
      points: 5,
      options: [],
    },
  ]);
  const assigned = await assignQuiz(course, 1, versionId);
  assert.equal(assigned.status, 201, failure(assigned));
  const learner = await learnerIn(course, "qclate");
  const lessonId = course.lessons[1]!.id;

  const attempt = await startAttempt(learner.client, assigned.body.data!.id);
  const choice = attempt.questions.find(
    (q) => q.questionType === "single_choice",
  )!;
  const written = attempt.questions.find(
    (q) => q.questionType === "short_answer",
  )!;
  const saved = await learner.client.put(
    `/v1/quiz-attempts/${attempt.id}/answers`,
    {
      answers: [
        {
          questionId: choice.id,
          responseValue: {
            selectedOptionIds: [choice.options.find((o) => o.text === "4")!.id],
          },
        },
        {
          questionId: written.id,
          responseValue: {
            selectedOptionIds: [],
            textResponse:
              "Assign a new value to it with dot or bracket notation: user.name = 'Asha'.",
          },
        },
      ],
    },
  );
  assert.equal(saved.status, 200, failure(saved));
  jevReplies = [new AiProviderError("overloaded", "TypeSafe is busy.")];
  const submitted = await learner.client.post(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, failure(submitted));
  assert.equal(
    await progressOf(learner.userId, lessonId),
    undefined,
    "not finished while it waits",
  );

  jevReplies = [{ score: 4, confidence: 0.95 }];
  await scoreWaitingAttempts({
    database: flow.database,
    grading: createWrittenGradingForJobs({
      database: flow.database,
      services: flow.services,
    }),
    now: new Date(Date.now() + 60_000),
  });
  assert.equal(
    Number((await progressOf(learner.userId, lessonId))?.progress_percent),
    100,
    "the late pass finished the lesson",
  );
});

await test("a pass on a removed quiz does not keep the lesson finished for the quiz that replaced it", async () => {
  const course = await quizCourse();
  const lessonId = course.lessons[1]!.id;
  const first = await publishedQuiz("Old quiz");
  const firstLink = await assignQuiz(course, 1, first.versionId);
  assert.equal(firstLink.status, 201, failure(firstLink));
  const learner = await learnerIn(course, "qcswap");
  await takeQuiz(learner.client, firstLink.body.data!.id, true);
  assert.equal(
    Number((await progressOf(learner.userId, lessonId))?.progress_percent),
    100,
  );

  const removed = await admin.delete(`/v1/quizzes/${first.quizId}`);
  assert.equal(removed.status, 200, failure(removed));
  const second = await publishedQuiz("New quiz");
  const secondLink = await assignQuiz(course, 1, second.versionId);
  assert.equal(secondLink.status, 201, failure(secondLink));
  // Taking the old quiz out hid the now-empty lesson; staff show it again
  // when they put the new quiz on it.
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "quiz", is_published: true })
    .where("id", "=", lessonId)
    .execute();
  await takeQuiz(learner.client, secondLink.body.data!.id, false);

  // A re-score finds no pass on the quiz the lesson holds: only the removed one passed.
  const reset = createLessonProgressResetService({ database: flow.database });
  assert.equal(
    await reset.clearQuizLessonForLearner(
      flow.database,
      learner.userId,
      lessonId,
    ),
    true,
    "the old quiz's pass no longer holds the lesson",
  );
  assert.equal(await progressOf(learner.userId, lessonId), undefined);
});

await test("a pass on a free-preview quiz does not write progress for someone with no access to the course", async () => {
  const course = await quizCourse();
  const lessonId = course.lessons[1]!.id;
  await flow.database
    .updateTable("course_lessons")
    .set({ is_preview: true })
    .where("id", "=", lessonId)
    .execute();
  const { versionId } = await publishedQuiz("Preview quiz");
  const assigned = await assignQuiz(course, 1, versionId);
  assert.equal(assigned.status, 201, failure(assigned));
  const visitor = await signedUpLearner(flow, "qcpreview");
  await takeQuiz(visitor.client, assigned.body.data!.id, true);
  assert.equal(
    await progressOf(visitor.userId, lessonId),
    undefined,
    "no access, so no saved progress",
  );
});

await flow.close();
