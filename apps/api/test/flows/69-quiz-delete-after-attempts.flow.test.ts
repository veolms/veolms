/**
 * Deleting a quiz learners have taken (owner, 16 Dec 2026). Staff can delete
 * a quiz, or take it off a lesson, after learners attempted it. Nothing a
 * learner did is erased: attempts and answers stay stored, the quiz simply
 * disappears for everyone, a finished lesson stays finished, an attempt on a
 * deleted quiz still counts for the refund rule, and a learner halfway
 * through it is told it was removed (410 QUIZ_REMOVED).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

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
import * as quizRepo from "../../src/modules/quizzes/shared/quiz.repository.ts";
import { createWrittenGradingForJobs } from "../../src/modules/quizzes/grading/written-grading.factory.ts";
import { scoreWaitingAttempts } from "../../src/modules/quizzes/grading/written-grading.worker.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface Quiz {
  id: string;
  learnerAttemptCount?: number;
  versions: { id: string; versionNumber: number; publishedAt: string | null }[];
}

interface Attempt {
  id: string;
  questions: {
    id: string;
    questionType: string;
    options: { id: string; text: string }[];
  }[];
}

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
  return await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${course.lessons[lessonIndex]!.id}/quiz-assignment`,
    { quizVersionId: versionId, maxAttempts: 3 },
  );
}

async function startAttempt(client: FlowClient, assignmentId: string) {
  const started = await client.post<Attempt>(
    `/v1/quiz-assignments/${assignmentId}/attempts`,
    {},
  );
  assert.ok(started.status === 200 || started.status === 201, failure(started));
  return started.body.data!;
}

function answerBody(attempt: Attempt, right: boolean) {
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

/** Two learners (one passes, one fails) and the admin each take the quiz. */
async function takenQuiz() {
  const course = await quizCourse();
  const { quizId, versionId } = await publishedQuiz("Taken quiz");
  const assigned = await assignQuiz(course, 1, versionId);
  assert.equal(assigned.status, 201, failure(assigned));
  const assignmentId = assigned.body.data!.id;
  const passer = await learnerIn(course, "qdpass");
  const failer = await learnerIn(course, "qdfail");
  const attemptIds = [
    await takeQuiz(passer.client, assignmentId, true),
    await takeQuiz(failer.client, assignmentId, false),
    // The person deleting and the course's creator are not counted.
    await takeQuiz(admin, assignmentId, true),
  ];
  return {
    course,
    quizId,
    versionId,
    assignmentId,
    passer,
    failer,
    attemptIds,
  };
}

async function storedRows(attemptIds: string[]) {
  const attempts = await flow.database
    .selectFrom("quiz_attempts")
    .select(["id", "status", "score_obtained", "is_passed"])
    .where("id", "in", attemptIds)
    .orderBy("id")
    .execute();
  const answers = await flow.database
    .selectFrom("quiz_attempt_answers")
    .select(["id", "attempt_id"])
    .where("attempt_id", "in", attemptIds)
    .orderBy("id")
    .execute();
  return { attempts, answers };
}

/** What learners and staff are shown of the quiz after it is removed. */
async function assertQuizGoneEverywhere(
  course: FlowCourse,
  assignmentId: string,
  learners: FlowClient[],
  attemptIds: string[],
) {
  for (const learner of learners) {
    const list = await learner.get<{ id: string }[]>(
      `/v1/courses/${course.id}/quiz-assignments`,
    );
    assert.equal(list.status, 200, failure(list));
    assert.deepEqual(
      list.body.data!.map((row) => row.id),
      [],
      "the learner's course quiz list",
    );
    const mine = await learner.get<{
      assignments: { id: string; courseId: string }[];
    }>("/v1/me/quizzes");
    assert.equal(mine.status, 200, failure(mine));
    assert.deepEqual(
      mine.body.data!.assignments.filter((row) => row.courseId === course.id),
      [],
      "the learner's quiz list",
    );
    const history = await learner.get<{ id: string }[]>(
      "/v1/me/quizzes/history",
    );
    assert.equal(history.status, 200, failure(history));
    assert.deepEqual(
      history.body.data!.filter((row) => attemptIds.includes(row.id)),
      [],
      "the learner's quiz history",
    );
  }
  const staffList = await admin.get<{ id: string }[]>(
    `/v1/courses/${course.id}/quiz-assignments`,
  );
  assert.equal(staffList.status, 200, failure(staffList));
  assert.ok(
    !staffList.body.data!.some((row) => row.id === assignmentId),
    "the staff quiz list",
  );
  const report = await admin.get<{
    totalQuizzes: number;
    quizzes: { assignmentId: string }[];
  }>(`/v1/courses/${course.id}/quiz-analytics`);
  assert.equal(report.status, 200, failure(report));
  assert.ok(
    !report.body.data!.quizzes.some((row) => row.assignmentId === assignmentId),
    "the course quiz report lists it",
  );
  assert.equal(report.body.data!.totalQuizzes, 0, "the course quiz report");
}

await test("deleting a quiz learners passed keeps attempts and answers, hides the quiz everywhere", async () => {
  const { course, quizId, assignmentId, passer, failer, attemptIds } =
    await takenQuiz();
  const before = await storedRows(attemptIds);
  assert.equal(before.attempts.length, 3);
  assert.ok(before.answers.length >= 3, "answers were saved");

  const author = await admin.get<Quiz>(`/v1/quizzes/${quizId}`);
  assert.equal(author.status, 200, failure(author));
  assert.equal(
    author.body.data!.learnerAttemptCount,
    2,
    "the two learners, not the person asking or the course's creator",
  );

  const deleted = await admin.delete(`/v1/quizzes/${quizId}`);
  assert.equal(deleted.status, 200, failure(deleted));

  assert.deepEqual(await storedRows(attemptIds), before);
  await assertQuizGoneEverywhere(
    course,
    assignmentId,
    [passer.client, failer.client],
    attemptIds,
  );
});

await test("taking a quiz off a lesson with attempts keeps attempts, and a new quiz can be put on the lesson", async () => {
  const { course, assignmentId, passer, failer, attemptIds } =
    await takenQuiz();
  const before = await storedRows(attemptIds);

  const taken = await admin.delete(`/v1/quiz-assignments/${assignmentId}`);
  assert.equal(taken.status, 200, failure(taken));

  assert.deepEqual(await storedRows(attemptIds), before);
  await assertQuizGoneEverywhere(
    course,
    assignmentId,
    [passer.client, failer.client],
    attemptIds,
  );

  const next = await publishedQuiz("Second quiz");
  const again = await assignQuiz(course, 1, next.versionId);
  assert.equal(again.status, 201, failure(again));
});

await test("a learner who passed keeps the lesson finished after the quiz is deleted and a video is attached", async () => {
  const { course, quizId, passer } = await takenQuiz();
  const lessonId = course.lessons[1]!.id;
  const reported = await passer.client.post(
    `/v1/learning-progress/${course.slug}/batch`,
    {
      items: [{ lessonId, progressPercent: 100 }],
      watchedSeconds: 0,
      timeZone: "Asia/Kolkata",
    },
  );
  assert.equal(reported.status, 200, failure(reported));
  const progress = () =>
    flow.database
      .selectFrom("learning_progress")
      .select(["progress_percent"])
      .where("user_id", "=", passer.userId)
      .where("lesson_id", "=", lessonId)
      .executeTakeFirst();
  assert.equal(
    Number((await progress())?.progress_percent),
    100,
    "the passer finished the quiz lesson",
  );

  const deleted = await admin.delete(`/v1/quizzes/${quizId}`);
  assert.equal(deleted.status, 200, failure(deleted));

  // The real attach path: the lesson editor saving a video as the lesson's
  // video content, which clears progress of learners who never passed.
  const other = await createCourse(flow, { pricing: "free", lessons: [{}] });
  const attached = await admin.put(
    `/v1/courses/${course.id}/lessons/${lessonId}/contents/video`,
    { mediaId: other.lessons[0]!.mediaId },
  );
  // 202: the attach starts processing of the new video.
  assert.equal(attached.status, 202, failure(attached));
  const lesson = await flow.database
    .selectFrom("course_lessons")
    .select(["content_type", "content_media_id"])
    .where("id", "=", lessonId)
    .executeTakeFirstOrThrow();
  assert.equal(lesson.content_type, "video");
  assert.equal(lesson.content_media_id, other.lessons[0]!.mediaId);

  assert.equal(
    Number((await progress())?.progress_percent),
    100,
    "the lesson stays finished",
  );
});

const QUIZ_COUNT = 11;

/** A course sold with a quiz pass; 11 quizzes, so 2 attempted is over 10%. */
async function quizPassCourse() {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: Array.from({ length: QUIZ_COUNT }, () => ({})),
  });
  const academy = await flow.database
    .selectFrom("academy")
    .select("id")
    .executeTakeFirstOrThrow();
  const pricingId = crypto.randomUUID();
  await flow.database
    .insertInto("course_quiz_pricing")
    .values({
      id: pricingId,
      course_id: course.id,
      pricing_type: "paid",
      price: 199,
      sale_price: null,
    })
    .execute();
  const quizIds: string[] = [];
  const assignmentIds: string[] = [];
  for (const lesson of course.lessons) {
    const quizId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    await flow.database
      .insertInto("quizzes")
      .values({
        id: quizId,
        academy_id: academy.id,
        creator_id: FLOW_ADMIN.id,
        title: "Flow quiz",
        description: null,
        status: "published",
        deleted_at: null,
      })
      .execute();
    await flow.database
      .insertInto("quiz_versions")
      .values({
        id: versionId,
        quiz_id: quizId,
        version_number: 1,
        instructions: null,
        published_at: new Date(),
      })
      .execute();
    const assignmentId = crypto.randomUUID();
    await flow.database
      .insertInto("quiz_assignments")
      .values({
        id: assignmentId,
        quiz_id: quizId,
        quiz_version_id: versionId,
        course_id: course.id,
        lesson_id: lesson.id,
        required: false,
        pass_percentage: 50,
        max_attempts: 3,
        time_limit_seconds: null,
        shuffle_questions: false,
        shuffle_options: false,
        feedback_mode: "after_submit",
        available_from: null,
        available_until: null,
      })
      .execute();
    quizIds.push(quizId);
    assignmentIds.push(assignmentId);
  }
  return { course, pricingId, quizIds, assignmentIds };
}

async function buyQuizPass(
  client: FlowClient,
  course: FlowCourse,
  pricingId: string,
) {
  await enrollForFree(client, course);
  const started = await client.post<{
    order: { id: string };
    gateway: { gatewayOrderId: string } | null;
  }>("/v1/checkout/orders", {
    items: [{ itemType: "quiz", quizPricingId: pricingId }],
  });
  assert.equal(started.status, 200, failure(started));
  const gateway = started.body.data!.gateway!;
  const paid = flow.gateway.pay(gateway.gatewayOrderId);
  const confirmed = await client.post("/v1/payments/verify", {
    orderId: started.body.data!.order.id,
    gatewayOrderId: gateway.gatewayOrderId,
    ...paid,
  });
  assert.equal(confirmed.status, 200, failure(confirmed));
  return started.body.data!.order.id;
}

async function attemptDirectly(userId: string, assignmentId: string) {
  const assignment = await flow.database
    .selectFrom("quiz_assignments")
    .select("quiz_version_id")
    .where("id", "=", assignmentId)
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("quiz_attempts")
    .values({
      id: crypto.randomUUID(),
      assignment_id: assignmentId,
      quiz_version_id: assignment.quiz_version_id,
      user_id: userId,
      attempt_number: 1,
      status: "submitted",
      expires_at: null,
      submitted_at: new Date(),
      score_obtained: null,
      max_score: null,
      score_percentage: null,
      is_passed: null,
    })
    .execute();
}

async function refundOption(client: FlowClient, orderId: string) {
  const list = await client.get<{
    orders: { id: string; refund?: { eligible: boolean; reasons: string[] } }[];
  }>("/v1/orders");
  assert.equal(list.status, 200, failure(list));
  const order = list.body.data!.orders.find((o) => o.id === orderId);
  assert.ok(order, "the order is in the learner's purchase history");
  return order.refund;
}

await test("a buyer over the 10% refund line stays not refundable after one attempted quiz is deleted", async () => {
  const { course, pricingId, quizIds, assignmentIds } = await quizPassCourse();
  const over = await signedUpLearner(flow, "qdrefundover");
  const idle = await signedUpLearner(flow, "qdrefundidle");
  const overOrder = await buyQuizPass(over.client, course, pricingId);
  const idleOrder = await buyQuizPass(idle.client, course, pricingId);
  // 2 of 11 is over 10%. If the deleted quiz stopped counting for this
  // buyer, 1 of 10 would be exactly 10% and the refund would open.
  await attemptDirectly(over.userId, assignmentIds[0]!);
  await attemptDirectly(over.userId, assignmentIds[1]!);

  const beforeOver = await refundOption(over.client, overOrder);
  const beforeIdle = await refundOption(idle.client, idleOrder);
  assert.equal(beforeOver?.eligible, false, "over the line before");
  assert.deepEqual(beforeOver?.reasons, [
    "You've attempted more than 10% of the quizzes.",
  ]);
  assert.equal(beforeIdle?.eligible, true, "the idle buyer can be refunded");

  const deleted = await admin.delete(`/v1/quizzes/${quizIds[0]!}`);
  assert.equal(deleted.status, 200, failure(deleted));

  assert.deepEqual(await refundOption(over.client, overOrder), beforeOver);
  assert.deepEqual(await refundOption(idle.client, idleOrder), beforeIdle);
});

await test("a learner mid-attempt gets QUIZ_REMOVED on save, submit and start, and no score is written", async () => {
  const course = await quizCourse();
  const { quizId, versionId } = await publishedQuiz("Mid-attempt quiz");
  const assigned = await assignQuiz(course, 1, versionId);
  assert.equal(assigned.status, 201, failure(assigned));
  const learner = await learnerIn(course, "qdmid");
  const attempt = await startAttempt(learner.client, assigned.body.data!.id);

  const deleted = await admin.delete(`/v1/quizzes/${quizId}`);
  assert.equal(deleted.status, 200, failure(deleted));

  const saved = await learner.client.put(
    `/v1/quiz-attempts/${attempt.id}/answers`,
    answerBody(attempt, true),
  );
  assert.equal(saved.status, 410, failure(saved));
  assert.equal(saved.body.error?.code, "QUIZ_REMOVED");
  const submitted = await learner.client.post(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 410, failure(submitted));
  assert.equal(submitted.body.error?.code, "QUIZ_REMOVED");

  // Starting a new attempt on the removed quiz is refused the same way.
  const restarted = await learner.client.post(
    `/v1/quiz-assignments/${assigned.body.data!.id}/attempts`,
    {},
  );
  assert.equal(restarted.status, 410, failure(restarted));
  assert.equal(restarted.body.error?.code, "QUIZ_REMOVED");

  const row = await flow.database
    .selectFrom("quiz_attempts")
    .select(["status", "score_obtained"])
    .where("id", "=", attempt.id)
    .executeTakeFirstOrThrow();
  assert.equal(row.status, "expired");
  assert.equal(row.score_obtained, null);
});

// ---- A submit waiting for AI grading when the quiz is removed ----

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

await test("a submit waiting for AI grading when the quiz is removed is graded later with no notice, email, progress or history", async () => {
  const configured = await admin.patch("/v1/platform/ai-settings", {
    enabled: true,
    apiKey: "sk-ant-flow-test-key-000000006969",
    monthlyBudgetUsd: null,
  });
  assert.equal(configured.status, 200, failure(configured));
  const key = await admin.put("/v1/platform/ai-providers/typesafe", {
    apiKey: "ts-flow-test-key-00000000000006969",
  });
  assert.equal(key.status, 200, failure(key));
  const model = await admin.patch("/v1/platform/ai-settings", {
    gradingModel: "jev-1.14.0",
  });
  assert.equal(model.status, 200, failure(model));

  const course = await quizCourse();
  const { quizId, versionId } = await publishedQuiz("Waiting quiz", [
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
  const assignmentId = assigned.body.data!.id;
  const learner = await learnerIn(course, "qdlate");

  const attempt = await startAttempt(learner.client, assignmentId);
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
  // The AI is down, so the submit waits to be checked.
  jevReplies = [new AiProviderError("overloaded", "TypeSafe is busy.")];
  const submitted = await learner.client.post<{
    status: string;
    beingChecked?: boolean;
  }>(`/v1/quiz-attempts/${attempt.id}/submit`, {});
  assert.equal(submitted.status, 200, failure(submitted));
  assert.equal(submitted.body.data!.status, "submitted");

  const noticesFor = () =>
    flow.database
      .selectFrom("notifications")
      .select("id")
      .where("recipient_user_id", "=", learner.userId)
      .execute();
  const noticesBefore = (await noticesFor()).length;
  const emailsBefore = flow.email.sent.filter(
    (mail) => mail.to === learner.learner.email.toLowerCase(),
  ).length;

  const deleted = await admin.delete(`/v1/quizzes/${quizId}`);
  assert.equal(deleted.status, 200, failure(deleted));

  jevReplies = [{ score: 4, confidence: 0.95 }];
  await scoreWaitingAttempts({
    database: flow.database,
    grading: createWrittenGradingForJobs({
      database: flow.database,
      services: flow.services,
    }),
    now: new Date(Date.now() + 60_000),
  });

  const finished = await flow.database
    .selectFrom("quiz_attempts")
    .select(["status", "is_passed"])
    .where("id", "=", attempt.id)
    .executeTakeFirstOrThrow();
  assert.equal(finished.status, "graded", "the waiting attempt is graded");
  assert.notEqual(finished.is_passed, null, "its score is stored");

  const events = await flow.database
    .selectFrom("outbox_events")
    .select("dedupe_key")
    .where("dedupe_key", "like", `%${attempt.id}%`)
    .execute();
  assert.deepEqual(events, [], "no pass or fail notice is queued");
  assert.equal((await noticesFor()).length, noticesBefore, "no notification");
  assert.equal(
    flow.email.sent.filter(
      (mail) => mail.to === learner.learner.email.toLowerCase(),
    ).length,
    emailsBefore,
    "no email",
  );
  const progress = await flow.database
    .selectFrom("learning_progress")
    .select("id")
    .where("user_id", "=", learner.userId)
    .where("lesson_id", "=", course.lessons[1]!.id)
    .execute();
  assert.deepEqual(progress, [], "no progress on the now-video lesson");
  const history = await learner.client.get<{ id: string }[]>(
    "/v1/me/quizzes/history",
  );
  assert.equal(history.status, 200, failure(history));
  assert.ok(
    !history.body.data!.some((row) => row.id === attempt.id),
    "the attempt stays out of the learner's history",
  );
});

await test("a removed link cannot be edited, and a second removal does nothing", async () => {
  const course = await quizCourse();
  const first = await publishedQuiz("Removal twice, first");
  const assigned = await assignQuiz(course, 1, first.versionId);
  assert.equal(assigned.status, 201, failure(assigned));
  const assignmentId = assigned.body.data!.id;
  const taken = await admin.delete(`/v1/quiz-assignments/${assignmentId}`);
  assert.equal(taken.status, 200, failure(taken));

  const patched = await admin.patch(`/v1/quiz-assignments/${assignmentId}`, {
    maxAttempts: 9,
  });
  assert.equal(patched.status, 404, failure(patched));
  const direct = await quizRepo.updateAssignment(flow.database, assignmentId, {
    max_attempts: 9,
  });
  assert.equal(direct, undefined, "no row updated");
  const stored = await flow.database
    .selectFrom("quiz_assignments")
    .select("max_attempts")
    .where("id", "=", assignmentId)
    .executeTakeFirstOrThrow();
  assert.equal(stored.max_attempts, 3, "settings unchanged");

  // A replacement quiz now sits on the lesson; removing the old link again
  // must not touch the lesson.
  const second = await publishedQuiz("Removal twice, second");
  const again = await assignQuiz(course, 1, second.versionId);
  assert.equal(again.status, 201, failure(again));
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "quiz" })
    .where("id", "=", course.lessons[1]!.id)
    .execute();
  assert.equal(
    await quizRepo.removeAssignment(flow.database, assignmentId),
    0,
    "a removed link is not removed again",
  );
  const deletedTwice = await admin.delete(
    `/v1/quiz-assignments/${assignmentId}`,
  );
  assert.equal(deletedTwice.status, 404, failure(deletedTwice));
  const lesson = await flow.database
    .selectFrom("course_lessons")
    .select("content_type")
    .where("id", "=", course.lessons[1]!.id)
    .executeTakeFirstOrThrow();
  assert.equal(lesson.content_type, "quiz", "the replacement keeps the lesson");
});

await test("deleting a quiz on two lessons expires the open attempt on each", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, { video: "none" }, { video: "none" }],
  });
  for (const index of [1, 2])
    await flow.database
      .updateTable("course_lessons")
      .set({ content_type: "quiz" })
      .where("id", "=", course.lessons[index]!.id)
      .execute();
  const { quizId, versionId } = await publishedQuiz("On two lessons");
  const onFirst = await assignQuiz(course, 1, versionId);
  const onSecond = await assignQuiz(course, 2, versionId);
  assert.equal(onFirst.status, 201, failure(onFirst));
  assert.equal(onSecond.status, 201, failure(onSecond));
  const learner = await learnerIn(course, "qdtwo");
  const open = [
    await startAttempt(learner.client, onFirst.body.data!.id),
    await startAttempt(learner.client, onSecond.body.data!.id),
  ];

  const deleted = await admin.delete(`/v1/quizzes/${quizId}`);
  assert.equal(deleted.status, 200, failure(deleted));
  const rows = await flow.database
    .selectFrom("quiz_attempts")
    .select("status")
    .where(
      "id",
      "in",
      open.map((attempt) => attempt.id),
    )
    .execute();
  assert.deepEqual(
    rows.map((row) => row.status),
    ["expired", "expired"],
  );
});

await test("a learner's autosave after the link is removed is refused and writes nothing", async () => {
  const course = await quizCourse();
  const { versionId } = await publishedQuiz("Autosave after removal");
  const assigned = await assignQuiz(course, 1, versionId);
  assert.equal(assigned.status, 201, failure(assigned));
  const assignmentId = assigned.body.data!.id;
  const learner = await learnerIn(course, "qdsave");
  const attempt = await startAttempt(learner.client, assignmentId);
  const removed = await admin.delete(`/v1/quiz-assignments/${assignmentId}`);
  assert.equal(removed.status, 200, failure(removed));

  const saved = await learner.client.put(
    `/v1/quiz-attempts/${attempt.id}/answers`,
    answerBody(attempt, true),
  );
  assert.equal(saved.status, 410, failure(saved));
  assert.equal(saved.body.error?.code, "QUIZ_REMOVED");
  const answers = await flow.database
    .selectFrom("quiz_attempt_answers")
    .select("id")
    .where("attempt_id", "=", attempt.id)
    .execute();
  assert.deepEqual(answers, []);
});

await flow.close();
