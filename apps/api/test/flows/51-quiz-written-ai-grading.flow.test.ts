/**
 * Written quiz answers scored by AI (owner, 2 Dec 2026). Before this, any
 * written answer within its length limits earned full points, so random
 * letters scored 5/5. Now Jev (TypeSafe) scores each answer on five steps
 * (0, 25, 50, 75, 100% of its points); without a Jev key the Economy chat
 * model scores them. A verdict the AI is unsure of is checked once more by
 * the Balanced model. While the AI works the attempt is "being checked":
 * no score, and no new attempt. If the AI fails, a worker tries again; if
 * AI is off, the old rule scores them. Old answers can be scored again;
 * a total that falls below the pass mark is no longer passed. The AI never gets the learner's name,
 * email or id.
 *
 * Each test sets AI up as it needs it and makes its own attempts, so any
 * one of them can run alone (--test-name-pattern).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

// The flow environment first: the API's config is read on first import,
// and without it the config points at the real database.
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import {
  AiProviderError,
  setAiProviderForTests,
} from "../../src/modules/ai/index.ts";
import type { AiProvider } from "../../src/modules/ai/index.ts";
import { createWrittenGradingForJobs } from "../../src/modules/quizzes/grading/written-grading.factory.ts";
import { scoreWaitingAttempts } from "../../src/modules/quizzes/grading/written-grading.worker.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const GIBBERISH =
  "Dnuyreeg45ui qwkejrh zxmcnv lkjasd poiuqwe mnbvcx asdfgh qwerty zxcvbn";
const HALF_RIGHT =
  "You change it with the dot, like the object then the name, I think it works.";
const RIGHT =
  "Assign a new value to it with dot or bracket notation: user.name = 'Asha'.";

/** What the fake AI is asked, to check what it may and may not read. */
const seen: string[] = [];
/** Jev's next verdicts (score 0–4, confidence), in order; or an error. A
 * promise holds Jev's answer back until the test settles it. */
type JevVerdict = { score: number; confidence: number };
let jevReplies: (JevVerdict | Error | Promise<JevVerdict>)[] = [];
/** The chat model's next replies: a level and confidence per question id. */
let chatReply:
  | ((ids: string[]) => { score: number; confidence: number; feedback: string })
  | Error = () => ({ score: 100, confidence: 0.9, feedback: "Good." });
const jevCalls: string[] = [];
const chatCalls: string[] = [];

setAiProviderForTests((provider): AiProvider => ({
  async generateJson(request) {
    seen.push(request.system, request.user);
    chatCalls.push(provider);
    if (chatReply instanceof Error) throw chatReply;
    const ids = [...request.user.matchAll(/Question id: (\S+)/gu)].map(
      (match) => match[1]!,
    );
    const reply = chatReply;
    return {
      text: JSON.stringify({
        answers: ids.map((questionId) => ({
          questionId,
          ...reply(ids),
        })),
      }),
      model: request.model,
      usage: {
        inputTokens: 900,
        outputTokens: 80,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      ending: "complete",
    };
  },
  async score(request) {
    seen.push(request.state, request.instructions);
    jevCalls.push(request.model);
    const next = await (jevReplies.shift() ?? { score: 4, confidence: 0.95 });
    if (next instanceof Error) throw next;
    return {
      ...next,
      model: request.model,
      usage: {
        inputTokens: 600,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    };
  },
}));

const saveKey = (provider: string, apiKey: string | null) =>
  admin.put(`/v1/platform/ai-providers/${provider}`, { apiKey });

interface Result {
  status: string;
  beingChecked?: boolean;
  score: number;
  maxScore: number;
  passed: boolean;
  answers?: {
    questionId: string;
    pointsAwarded: number;
    isCorrect: boolean;
    writtenGrade?: {
      score: number;
      label: string;
      feedback: string | null;
      source: "ai" | "rule";
    } | null;
  }[];
}

interface Attempt {
  id: string;
  questions: {
    id: string;
    questionType: string;
    options: { id: string; text: string }[];
  }[];
}

/** A learner on a fresh attempt of a quiz: a 1-point choice and a 5-point written answer. */
async function learnerOnQuiz(passPercentage = 60) {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const signedUp = await signedUpLearner(flow, "writtenai");
  const enrolled = await enrollForFree(signedUp.client, course);
  assert.equal(enrolled.status, 200, JSON.stringify(enrolled.body));
  const created = await admin.post<{ id: string }>("/v1/quizzes/complete", {
    title: "Objects quiz",
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which one is an object literal?",
        points: 1,
        options: [
          { text: "{}", isCorrect: true },
          { text: "[]", isCorrect: false },
        ],
      },
      {
        questionType: "short_answer",
        prompt: "How do you update a property of an existing object?",
        explanation: "Assign to it: obj.key = value or obj['key'] = value.",
        points: 5,
        options: [],
      },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const published = await admin.post<{
    versions: {
      id: string;
      versionNumber: number;
      publishedAt: string | null;
    }[];
  }>(`/v1/quizzes/${created.body.data!.id}/publish`, {});
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const versionId = published.body
    .data!.versions.filter((version) => version.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0]!.id;
  const attached = await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    {
      quizVersionId: versionId,
      feedbackMode: "after_submit",
      passPercentage,
      maxAttempts: 3,
    },
  );
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
  const assignmentId = attached.body.data!.id;
  const attempt = await start(signedUp.client, assignmentId);
  return { ...signedUp, assignmentId, attempt };
}

async function start(learner: FlowClient, assignmentId: string) {
  const started = await learner.post<Attempt>(
    `/v1/quiz-assignments/${assignmentId}/attempts`,
    {},
  );
  assert.ok(
    started.status === 200 || started.status === 201,
    JSON.stringify(started.body),
  );
  return started.body.data!;
}

/** Answers both questions (the choice rightly) and submits. */
async function answerAndSubmit(
  learner: FlowClient,
  attempt: Attempt,
  written: string,
) {
  const choice = attempt.questions.find(
    (question) => question.questionType === "single_choice",
  )!;
  const text = attempt.questions.find(
    (question) => question.questionType === "short_answer",
  )!;
  const saved = await learner.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
    answers: [
      {
        questionId: choice.id,
        responseValue: {
          selectedOptionIds: [
            choice.options.find((option) => option.text === "{}")!.id,
          ],
        },
      },
      {
        questionId: text.id,
        responseValue: { selectedOptionIds: [], textResponse: written },
      },
    ],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const submitted = await learner.post<Result>(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  return { result: submitted.body.data!, writtenId: text.id };
}

const writtenOf = (result: Result, writtenId: string) =>
  result.answers!.find((answer) => answer.questionId === writtenId)!;

/** The grading as the API's background worker builds it. */
const grading = () =>
  createWrittenGradingForJobs({
    database: flow.database,
    services: flow.services,
  });

const JEV_KEY = "ts-flow-test-key-00000000000005151";

/**
 * Whether this file last left AI on with Jev scoring. The settings routes
 * allow 20 saves a minute, so they are saved only when this is not so.
 */
let aiIsOn = false;

/**
 * AI on, with Jev and a chat model connected and Jev scoring written
 * answers; the fake AI back to its defaults. Returns the settings.
 */
async function aiOn() {
  jevReplies = [];
  chatReply = () => ({ score: 100, confidence: 0.9, feedback: "Good." });
  if (aiIsOn)
    return await admin.get<{ settings: { gradingModel: string } }>(
      "/v1/platform/ai-settings",
    );
  const saved = await admin.patch("/v1/platform/ai-settings", {
    enabled: true,
    apiKey: "sk-ant-flow-test-key-000000005151",
    monthlyBudgetUsd: null,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const jev = await saveKey("typesafe", JEV_KEY);
  assert.equal(jev.status, 200, JSON.stringify(jev.body));
  const settings = await admin.patch<{ settings: { gradingModel: string } }>(
    "/v1/platform/ai-settings",
    { gradingModel: "jev-1.14.0" },
  );
  aiIsOn = settings.status === 200;
  return settings;
}

async function aiOff() {
  aiIsOn = false;
  const saved = await admin.patch("/v1/platform/ai-settings", {
    enabled: false,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
}

await test("AI is on, with Jev and a chat model connected", async () => {
  const settings = await aiOn();
  assert.equal(settings.status, 200, JSON.stringify(settings.body));
  assert.equal(settings.body.data!.settings.gradingModel, "jev-1.14.0");
});

await test("gibberish scores 0, not full points; the AI never sees who wrote it", async () => {
  await aiOn();
  const { client, learner, userId, attempt } = await learnerOnQuiz();
  seen.length = 0;
  jevReplies = [{ score: 0, confidence: 0.97 }];
  const { result, writtenId } = await answerAndSubmit(
    client,
    attempt,
    GIBBERISH,
  );
  assert.equal(result.status, "graded");
  assert.equal(result.beingChecked, undefined);
  assert.equal(result.score, 1, "only the choice question's point");
  assert.equal(result.passed, false);
  const written = writtenOf(result, writtenId);
  assert.equal(written.pointsAwarded, 0);
  assert.equal(written.isCorrect, false);
  assert.deepEqual(written.writtenGrade, {
    score: 0,
    label: "incorrect",
    feedback: null,
    source: "ai",
  });
  const sent = seen.join("\n");
  assert.ok(sent.includes(GIBBERISH), "the answer is what is judged");
  for (const secret of [learner.email, learner.displayName, userId])
    assert.ok(!sent.includes(secret), "nothing that names the learner");
});

await test("a half-right answer gets half the points (partial credit)", async () => {
  await aiOn();
  const { client, attempt } = await learnerOnQuiz();
  jevReplies = [{ score: 2, confidence: 0.9 }];
  const { result, writtenId } = await answerAndSubmit(
    client,
    attempt,
    HALF_RIGHT,
  );
  const written = writtenOf(result, writtenId);
  assert.equal(written.pointsAwarded, 2.5);
  assert.equal(written.writtenGrade!.label, "partly_correct");
  assert.equal(result.score, 3.5);
  assert.equal(result.passed, false, "3.5 of 6 is 58%: under the 60% mark");
});

await test("an unsure verdict is checked by the Balanced model, whose reason is shown", async () => {
  await aiOn();
  const { client, attempt, assignmentId, userId } = await learnerOnQuiz();
  jevReplies = [{ score: 1, confidence: 0.3 }];
  chatCalls.length = 0;
  chatReply = () => ({
    score: 75,
    confidence: 0.85,
    feedback: "Right idea; say how bracket notation works too.",
  });
  const { result, writtenId } = await answerAndSubmit(client, attempt, RIGHT);
  assert.equal(chatCalls.length, 1, "one re-check");
  const written = writtenOf(result, writtenId);
  assert.equal(written.pointsAwarded, 3.75);
  assert.equal(written.isCorrect, true, "mostly correct counts as correct");
  assert.equal(
    written.writtenGrade!.feedback,
    "Right idea; say how bracket notation works too.",
  );

  // Staff see the same, and that the AI was sure in the end.
  const submission = await admin.get<{
    attempt: {
      questions: {
        id: string;
        writtenGrade: { score: number; unsure: boolean } | null;
      }[];
    };
  }>(`/v1/quiz-assignments/${assignmentId}/students/${userId}/submission`);
  assert.equal(submission.status, 200, JSON.stringify(submission.body));
  const staffView = submission.body.data!.attempt.questions.find(
    (question) => question.id === writtenId,
  )!;
  assert.deepEqual(
    [staffView.writtenGrade!.score, staffView.writtenGrade!.unsure],
    [75, false],
  );
});

await test("still unsure after the re-check: marked unsure for staff", async () => {
  await aiOn();
  const { client, attempt, assignmentId, userId } = await learnerOnQuiz();
  jevReplies = [{ score: 2, confidence: 0.4 }];
  chatReply = () => ({ score: 50, confidence: 0.4, feedback: "Hard to tell." });
  const { writtenId } = await answerAndSubmit(client, attempt, HALF_RIGHT);
  const submission = await admin.get<{
    attempt: {
      questions: { id: string; writtenGrade: { unsure: boolean } | null }[];
    };
  }>(`/v1/quiz-assignments/${assignmentId}/students/${userId}/submission`);
  const staffView = submission.body.data!.attempt.questions.find(
    (question) => question.id === writtenId,
  )!;
  assert.equal(staffView.writtenGrade!.unsure, true);
});

await test("the AI fails: being checked, no new attempt yet; the worker scores it later", async () => {
  await aiOn();
  const { client, attempt, assignmentId } = await learnerOnQuiz();
  jevReplies = [new AiProviderError("overloaded", "TypeSafe is busy.")];
  const { result, writtenId } = await answerAndSubmit(client, attempt, RIGHT);
  assert.equal(result.status, "submitted");
  assert.equal(result.beingChecked, true);
  assert.equal(writtenOf(result, writtenId).pointsAwarded, 0);
  assert.equal(writtenOf(result, writtenId).writtenGrade, null);

  const again = await client.post(
    `/v1/quiz-assignments/${assignmentId}/attempts`,
    {},
  );
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.equal(
    (again.body.error as { code?: string }).code,
    "QUIZ_ATTEMPT_BEING_CHECKED",
  );

  // A submit this fresh is left to its own request; a minute later the
  // worker scores it.
  jevReplies = [{ score: 4, confidence: 0.95 }];
  const counts = await scoreWaitingAttempts({
    database: flow.database,
    grading: grading(),
    now: new Date(Date.now() + 60_000),
  });
  assert.ok(counts.scored >= 1, JSON.stringify(counts));
  const read = await client.get<Result>(
    `/v1/quiz-attempts/${attempt.id}/result`,
  );
  assert.equal(read.body.data!.status, "graded");
  assert.equal(writtenOf(read.body.data!, writtenId).pointsAwarded, 5);
  assert.equal(read.body.data!.passed, true);

  const notice = await flow.database
    .selectFrom("outbox_events")
    .select("dedupe_key")
    .where("dedupe_key", "=", `quiz:passed:${attempt.id}`)
    .executeTakeFirst();
  assert.ok(notice, "the pass notice is sent once scored");
});

await test("AI turned off while an attempt is being checked: the old rule scores it", async () => {
  await aiOn();
  const { client, attempt } = await learnerOnQuiz();
  jevReplies = [new AiProviderError("network", "Could not reach TypeSafe.")];
  const { result, writtenId } = await answerAndSubmit(
    client,
    attempt,
    GIBBERISH,
  );
  assert.equal(result.beingChecked, true);
  await aiOff();
  await scoreWaitingAttempts({
    database: flow.database,
    grading: grading(),
    now: new Date(Date.now() + 60_000),
  });
  const read = await client.get<Result>(
    `/v1/quiz-attempts/${attempt.id}/result`,
  );
  assert.equal(read.body.data!.status, "graded");
  const written = writtenOf(read.body.data!, writtenId);
  assert.equal(written.pointsAwarded, 5);
  assert.equal(written.writtenGrade!.source, "rule");
});

/** An attempt submitted with AI off: the written answer by the old rule. */
async function ruleScoredAttempt() {
  await aiOff();
  const { client, attempt } = await learnerOnQuiz();
  const calls = jevCalls.length + chatCalls.length;
  const { result, writtenId } = await answerAndSubmit(
    client,
    attempt,
    GIBBERISH,
  );
  return { client, attempt, result, writtenId, calls };
}

await test("AI off: written answers are scored as before, at once", async () => {
  const { result, writtenId, calls } = await ruleScoredAttempt();
  assert.equal(result.status, "graded");
  assert.equal(writtenOf(result, writtenId).pointsAwarded, 5);
  assert.equal(writtenOf(result, writtenId).writtenGrade!.source, "rule");
  assert.equal(result.passed, true);
  assert.equal(jevCalls.length + chatCalls.length, calls, "no AI call");
});

await test("without a Jev key the Economy chat model scores the answers", async () => {
  await aiOn();
  aiIsOn = false;
  await saveKey("typesafe", null);
  const { client, attempt } = await learnerOnQuiz();
  const jevBefore = jevCalls.length;
  chatCalls.length = 0;
  chatReply = () => ({ score: 25, confidence: 0.9, feedback: "Thin." });
  const { result, writtenId } = await answerAndSubmit(
    client,
    attempt,
    HALF_RIGHT,
  );
  assert.equal(jevCalls.length, jevBefore, "Jev is not asked");
  assert.equal(chatCalls.length, 1, "one call for the attempt's answers");
  assert.equal(writtenOf(result, writtenId).pointsAwarded, 1.25);
  assert.equal(writtenOf(result, writtenId).writtenGrade!.feedback, "Thin.");
  await saveKey("typesafe", JEV_KEY);
});

await test("old answers scored by the rule are scored again; a total below the pass mark is no longer passed", async () => {
  const old = await ruleScoredAttempt();
  assert.equal(old.result.passed, true, "passed by the old rule");
  const ruleAttempt = {
    id: old.attempt.id,
    writtenId: old.writtenId,
    client: old.client,
  };
  await aiOn();
  jevReplies = [{ score: 0, confidence: 0.97 }];
  const before = await flow.database
    .selectFrom("outbox_events")
    .select("dedupe_key")
    .where("dedupe_key", "like", `quiz:%:${ruleAttempt.id}`)
    .execute();
  const rescored = await grading().scoreAttempt(ruleAttempt.id, {
    notify: false,
    rescore: true,
  });
  assert.ok(rescored, "the attempt was scored again");
  const read = await ruleAttempt.client.get<Result>(
    `/v1/quiz-attempts/${ruleAttempt.id}/result`,
  );
  const written = writtenOf(read.body.data!, ruleAttempt.writtenId);
  assert.equal(written.pointsAwarded, 0);
  assert.equal(written.writtenGrade!.source, "ai");
  assert.equal(read.body.data!.score, 1);
  assert.equal(read.body.data!.passed, false, "1 of 10 is below the pass mark");
  const after = await flow.database
    .selectFrom("outbox_events")
    .select("dedupe_key")
    .where("dedupe_key", "like", `quiz:%:${ruleAttempt.id}`)
    .execute();
  assert.equal(after.length, before.length, "no notice is sent");
});

await test("a re-score keeps the pass mark the try was graded by, even after the teacher raises it", async () => {
  await aiOff();
  const { client, attempt, assignmentId } = await learnerOnQuiz(60);
  const { result, writtenId } = await answerAndSubmit(client, attempt, RIGHT);
  assert.equal(result.passed, true, "passed by the old rule at a mark of 60");
  const raised = await admin.patch(`/v1/quiz-assignments/${assignmentId}`, {
    passPercentage: 90,
  });
  assert.equal(raised.status, 200, JSON.stringify(raised.body));
  await aiOn();
  jevReplies = [{ score: 3, confidence: 0.97 }]; // 75%: 4.75 of 6 is 79%
  const rescored = await grading().scoreAttempt(attempt.id, {
    notify: false,
    rescore: true,
  });
  assert.ok(rescored, "the attempt was scored again");
  const read = await client.get<Result>(
    `/v1/quiz-attempts/${attempt.id}/result`,
  );
  assert.equal(writtenOf(read.body.data!, writtenId).pointsAwarded, 3.75);
  assert.equal(read.body.data!.passed, true, "79% still passes the mark of 60");
  const row = await flow.database
    .selectFrom("quiz_attempts")
    .select(["is_passed", "pass_percentage"])
    .where("id", "=", attempt.id)
    .executeTakeFirstOrThrow();
  assert.equal(row.is_passed, true);
  assert.equal(Number(row.pass_percentage), 60, "its own mark is kept");
});

await test("an attempt closed long after its deadline is still scored by AI, not by the old rule", async () => {
  await aiOn();
  const { client, attempt } = await learnerOnQuiz();
  const choice = attempt.questions.find(
    (question) => question.questionType === "single_choice",
  )!;
  const text = attempt.questions.find(
    (question) => question.questionType === "short_answer",
  )!;
  const saved = await client.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
    answers: [
      {
        questionId: choice.id,
        responseValue: {
          selectedOptionIds: [
            choice.options.find((option) => option.text === "{}")!.id,
          ],
        },
      },
      {
        questionId: text.id,
        responseValue: { selectedOptionIds: [], textResponse: GIBBERISH },
      },
    ],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  // Its time ran out two days ago and nobody closed it until now.
  await flow.database
    .updateTable("quiz_attempts")
    .set({ expires_at: new Date(Date.now() - 2 * 24 * 60 * 60_000) })
    .where("id", "=", attempt.id)
    .execute();
  jevReplies = [new AiProviderError("overloaded", "TypeSafe is busy.")];
  await client.post(`/v1/quiz-attempts/${attempt.id}/submit`, {});
  const waiting = await client.get<Result>(
    `/v1/quiz-attempts/${attempt.id}/result`,
  );
  assert.equal(waiting.body.data!.beingChecked, true);

  // A minute later the worker asks the AI, though the deadline is two
  // days old: the day of waiting counts from when scoring started.
  jevReplies = [{ score: 0, confidence: 0.97 }];
  await scoreWaitingAttempts({
    database: flow.database,
    grading: grading(),
    now: new Date(Date.now() + 60_000),
  });
  const read = await client.get<Result>(
    `/v1/quiz-attempts/${attempt.id}/result`,
  );
  assert.equal(read.body.data!.status, "graded");
  const written = writtenOf(read.body.data!, text.id);
  assert.equal(written.writtenGrade!.source, "ai");
  assert.equal(written.pointsAwarded, 0, "random letters get no points");
});

await test("a submit held up before it closes the attempt still has its own 30 seconds before the worker steps in", async () => {
  await aiOn();
  const { client, attempt } = await learnerOnQuiz();
  const choice = attempt.questions.find(
    (question) => question.questionType === "single_choice",
  )!;
  const text = attempt.questions.find(
    (question) => question.questionType === "short_answer",
  )!;
  const saved = await client.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
    answers: [
      {
        questionId: choice.id,
        responseValue: {
          selectedOptionIds: [
            choice.options.find((option) => option.text === "{}")!.id,
          ],
        },
      },
      {
        questionId: text.id,
        responseValue: { selectedOptionIds: [], textResponse: RIGHT },
      },
    ],
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  // Another request holds the attempt, so the submit waits before it can
  // close it. Its scoring then fails, and the attempt waits for the worker.
  jevReplies = [new AiProviderError("overloaded", "TypeSafe is busy.")];
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let lockTaken!: () => void;
  const taken = new Promise<void>((resolve) => (lockTaken = resolve));
  const holding = flow.database.transaction().execute(async (trx) => {
    await trx
      .selectFrom("quiz_attempts")
      .select("id")
      .where("id", "=", attempt.id)
      .forUpdate()
      .execute();
    lockTaken();
    await released;
  });
  await taken;
  const submitting = client.post<Result>(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  const releasedAt = Date.now();
  release();
  await holding;
  const submitted = await submitting;
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.data!.beingChecked, true);

  // The worker's wait counts from when the attempt was closed, not from
  // when the submit arrived.
  const row = await flow.database
    .selectFrom("quiz_attempts")
    .select("grading_since")
    .where("id", "=", attempt.id)
    .executeTakeFirstOrThrow();
  assert.ok(
    row.grading_since && row.grading_since.getTime() >= releasedAt,
    `scoring started ${row.grading_since?.toISOString()}, before the attempt was closed at ${new Date(releasedAt).toISOString()}`,
  );
});

await test("while a submit is still being scored, the worker leaves the attempt alone", async () => {
  await aiOn();
  const { client, attempt } = await learnerOnQuiz();
  let answer!: (verdict: JevVerdict) => void;
  jevReplies = [new Promise<JevVerdict>((resolve) => (answer = resolve))];
  const callsBefore = jevCalls.length;
  const submitting = answerAndSubmit(client, attempt, RIGHT);
  for (let waited = 0; jevCalls.length === callsBefore; waited += 1) {
    assert.ok(waited < 500, "the submit never asked Jev");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  // Past the worker's 30-second wait, but the submit is still scoring.
  // (The worker may score attempts other tests left waiting.)
  await scoreWaitingAttempts({
    database: flow.database,
    grading: grading(),
    now: new Date(Date.now() + 40_000),
  });
  const row = await flow.database
    .selectFrom("quiz_attempts")
    .select("status")
    .where("id", "=", attempt.id)
    .executeTakeFirstOrThrow();
  assert.equal(row.status, "submitted", "the worker scored it too");

  answer({ score: 4, confidence: 0.95 });
  const { result, writtenId } = await submitting;
  assert.equal(result.status, "graded");
  assert.equal(writtenOf(result, writtenId).pointsAwarded, 5);
});

setAiProviderForTests(null);
await flow.close();
