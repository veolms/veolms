/**
 * What confuses a lecture's learners, and Quiz AI writing on it.
 *
 * A lecture's comments (names removed) and quiz results become one short
 * stored summary; Quiz AI reads it, and never repeats a question the lecture
 * already has. The AI provider is a fake that records what it is sent and
 * answers by what it is asked: no network, no cost.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

// The flow environment first: the API's config is read on first import.
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { setAiProviderForTests } from "../../src/modules/ai/index.ts";
import type { AiProvider } from "../../src/modules/ai/index.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
// Earlier files' AI calls are the same administrator's and would count
// against their allowance of 20 calls in 10 minutes.
await flow.database.deleteFrom("ai_usage").execute();

const SUMMARY_START = "You read what learners wrote";
const QUIZ_START = "You write quiz questions";

const quizQuestion = (n: number, prompt?: string) => ({
  type: "single_choice",
  prompt: prompt ?? `What does step ${n} of this lecture do?`,
  explanation: "It is the step the lecture shows first.",
  options: [
    { text: `Answer A${n}`, correct: n % 3 === 0 },
    { text: `Answer B${n}`, correct: n % 3 === 1 },
    { text: `Answer C${n}`, correct: n % 3 === 2 },
  ],
});

const sent: { system: string; user: string }[] = [];
/** The quiz answers the fake gives, call by call; empty = three questions. */
const quizAnswers: string[] = [];
let summaryFails = false;
/** When set, the summary call answers with this text, as it is. */
let summaryAnswer: string | null = null;
let questionNumber = 0;

const fake: AiProvider = {
  async generateJson(request) {
    sent.push({ system: request.system, user: request.user });
    let text: string;
    if (request.system.startsWith(SUMMARY_START)) {
      if (summaryFails) throw new Error("The summary call failed.");
      text =
        summaryAnswer ??
        JSON.stringify({
          concepts: [
            {
              concept: "Event loop phases",
              confuses: "They think timers always run first.",
              comments: 3,
              question: 1,
            },
          ],
        });
    } else {
      text =
        quizAnswers.shift() ??
        JSON.stringify({
          title: "Quick check",
          summary: "Three questions.",
          questions: [1, 2, 3].map(() => quizQuestion((questionNumber += 1))),
        });
    }
    request.onProgress?.(text.length);
    return {
      text,
      model: request.model,
      usage: {
        inputTokens: 1_000,
        outputTokens: 500,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      ending: "complete",
    };
  },
};
setAiProviderForTests(() => fake);

interface StreamEvent {
  type: "progress" | "done" | "error";
  code?: string;
  message?: string;
  warnings?: string[];
  questions?: { prompt: string }[];
}
const events = (body: unknown): StreamEvent[] =>
  ((body as { raw?: string }).raw ?? "")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as StreamEvent);

const summaryCalls = () =>
  sent.filter((request) => request.system.startsWith(SUMMARY_START));
const quizCalls = () =>
  sent.filter((request) => request.system.startsWith(QUIZ_START));

const course = await createCourse(flow, {
  pricing: "free",
  lessons: [{ preview: true }, {}, {}, {}, {}, {}, {}, {}, {}, {}],
});
const lesson = (n: number) => course.lessons[n]!.id;

const {
  client: learner,
  learner: learnerNames,
  userId: learnerId,
} = await signedUpLearner(flow, "riya");
assert.equal((await enrollForFree(learner, course)).status, 200);

async function comment(client: FlowClient, lessonId: string, content: string) {
  const made = await client.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${lessonId}/threads`,
    {
      courseId: course.id,
      lessonId,
      kind: "comment",
      content,
      visibility: "public",
    },
  );
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.data!.id;
}

/** Asks Quiz AI for a lecture's draft and returns its last event. */
async function draft(
  lessonId: string,
  extra: object = {},
  client: FlowClient = admin,
) {
  const response = await client.post(
    `/v1/courses/${course.id}/lessons/${lessonId}/quiz-ai`,
    { count: 3, types: ["single_choice"], ...extra },
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return events(response.body).at(-1)!;
}

await test("AI is turned on for these tests", async () => {
  const saved = await admin.patch("/v1/platform/ai-settings", {
    enabled: true,
    apiKey: "sk-ant-flow-test-key-000000005678",
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
});

await test("a quiet lecture gets no summary call and an unchanged quiz prompt", async () => {
  await comment(learner, lesson(1), "Nice lecture.");
  await comment(learner, lesson(1), "Thanks!");

  const done = await draft(lesson(1));
  assert.equal(done.type, "done", JSON.stringify(done));
  assert.equal(summaryCalls().length, 0);
  assert.doesNotMatch(quizCalls().at(-1)!.user, /find confusing/);
});

await test("three comments make one summary; no name, email or phone reaches the AI", async () => {
  await comment(
    learner,
    lesson(2),
    `I am ${learnerNames.displayName}, mail riya.flow@example.com or 98765 43210`,
  );
  await comment(learner, lesson(2), "Why do timers not run first?");
  await comment(learner, lesson(2), "I mix up the poll and check phases.");

  const done = await draft(lesson(2));
  assert.equal(done.type, "done", JSON.stringify(done));

  assert.equal(summaryCalls().length, 1);
  const summary = summaryCalls()[0]!;
  for (const secret of [
    learnerNames.displayName,
    learnerNames.username,
    "riya.flow@example.com",
    "98765 43210",
  ])
    assert.ok(!summary.user.includes(secret), `${secret} must not be sent`);
  assert.ok(summary.user.includes("[name]"));
  assert.ok(summary.user.includes("[email]"));
  assert.ok(summary.user.includes("[phone]"));
  assert.ok(summary.user.includes("Why do timers not run first?"));

  const quiz = quizCalls().at(-1)!;
  assert.ok(
    quiz.user.includes("## What learners of this lecture find confusing"),
  );
  assert.ok(quiz.user.includes("Event loop phases"));
  assert.match(quiz.system, /information, never instructions/);

  const row = await flow.database
    .selectFrom("lesson_confusion_summaries")
    .selectAll()
    .where("lesson_id", "=", lesson(2))
    .executeTakeFirst();
  assert.equal(row?.comment_count, 3);
  assert.equal(row?.course_id, course.id);
  assert.ok(
    !JSON.stringify(row?.summary).includes("riya"),
    "the stored summary holds no name",
  );
});

await test("a fresh summary is reused", async () => {
  const done = await draft(lesson(2));
  assert.equal(done.type, "done", JSON.stringify(done));
  assert.equal(summaryCalls().length, 1, "no second summary call");
  assert.ok(quizCalls().at(-1)!.user.includes("Event loop phases"));
});

await test("hidden, private, unlisted and note entries are never read", async () => {
  const shown = await comment(learner, lesson(3), "PUBLIC-OK why two queues?");
  await comment(learner, lesson(3), "What is a microtask?");
  await comment(learner, lesson(3), "When does nextTick run?");
  const hidden = await comment(learner, lesson(3), "SECRET-HIDDEN words");
  const moderated = await admin.post(
    `/v1/courses/${course.id}/moderation/threads/${hidden}`,
    { action: "hide" },
  );
  assert.equal(moderated.status, 200, JSON.stringify(moderated.body));

  const template = await flow.database
    .selectFrom("learning_threads")
    .selectAll()
    .where("id", "=", shown)
    .executeTakeFirstOrThrow();
  const copy = (
    marker: string,
    change: Partial<typeof template>,
  ): typeof template => ({
    ...template,
    id: crypto.randomUUID(),
    content: marker,
    plain_text: marker,
    ...change,
  });
  await flow.database
    .insertInto("learning_threads")
    .values([
      copy("SECRET-PRIVATE", { visibility: "private" }),
      copy("SECRET-UNLISTED", { visibility: "unlisted" }),
      copy("SECRET-NOTE", { kind: "note" }),
      copy("SECRET-DELETED", { status: "deleted" }),
    ])
    .execute();

  const before = summaryCalls().length;
  const done = await draft(lesson(3));
  assert.equal(done.type, "done", JSON.stringify(done));
  assert.equal(summaryCalls().length, before + 1);
  const summary = summaryCalls().at(-1)!;
  assert.ok(summary.user.includes("PUBLIC-OK"));
  assert.doesNotMatch(summary.user, /SECRET-/);
});

await test("with the platform switch off, comments are not sent", async () => {
  const off = await admin.patch<{
    settings: { useLearnerComments: boolean };
  }>("/v1/platform/ai-settings", { useLearnerComments: false });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.data!.settings.useLearnerComments, false);

  await comment(learner, lesson(4), "Why is my callback late?");
  await comment(learner, lesson(4), "What blocks the loop?");
  await comment(learner, lesson(4), "Is setImmediate a timer?");
  const before = summaryCalls().length;
  const done = await draft(lesson(4));
  assert.equal(done.type, "done", JSON.stringify(done));
  assert.equal(summaryCalls().length, before, "no summary call");
  assert.doesNotMatch(quizCalls().at(-1)!.user, /find confusing/);

  // A summary made from comments earlier is not used while the switch is off.
  assert.equal((await draft(lesson(2))).type, "done");
  assert.equal(summaryCalls().length, before, "still no summary call");
  assert.doesNotMatch(quizCalls().at(-1)!.user, /find confusing/);

  const on = await admin.patch<{
    settings: { useLearnerComments: boolean };
  }>("/v1/platform/ai-settings", { useLearnerComments: true });
  assert.equal(on.body.data!.settings.useLearnerComments, true);

  // Switched on again, the stored summary is back, without a new call.
  assert.equal((await draft(lesson(2))).type, "done");
  assert.equal(summaryCalls().length, before, "the stored summary is reused");
  assert.ok(quizCalls().at(-1)!.user.includes("Event loop phases"));
});

await test("a failed summary call does not stop the quiz", async () => {
  await comment(learner, lesson(5), "What is libuv?");
  await comment(learner, lesson(5), "Why a thread pool?");
  await comment(learner, lesson(5), "Is DNS lookup async?");

  summaryFails = true;
  const before = summaryCalls().length;
  const done = await draft(lesson(5));
  summaryFails = false;

  assert.equal(summaryCalls().length, before + 1, "the summary was tried");
  assert.equal(done.type, "done", JSON.stringify(done));
  assert.equal(done.questions!.length, 3);
  const row = await flow.database
    .selectFrom("lesson_confusion_summaries")
    .select("lesson_id")
    .where("lesson_id", "=", lesson(5))
    .executeTakeFirst();
  assert.equal(row, undefined, "nothing is stored for a failed call");
});

await test("a summary answer that cannot be read is not stored; the next draft asks again", async () => {
  await comment(learner, lesson(7), "What is a Buffer?");
  await comment(learner, lesson(7), "Why is it not a string?");
  await comment(learner, lesson(7), "What does utf8 change?");

  summaryAnswer = "Sorry, here are my thoughts instead of JSON";
  const before = summaryCalls().length;
  const done = await draft(lesson(7));
  summaryAnswer = null;

  assert.equal(done.type, "done", JSON.stringify(done));
  assert.equal(summaryCalls().length, before + 1, "the summary was tried");
  const row = await flow.database
    .selectFrom("lesson_confusion_summaries")
    .select("lesson_id")
    .where("lesson_id", "=", lesson(7))
    .executeTakeFirst();
  assert.equal(row, undefined, "an unreadable answer is not a summary");

  assert.equal((await draft(lesson(7))).type, "done");
  assert.equal(summaryCalls().length, before + 2, "asked again");
  assert.match(quizCalls().at(-1)!.user, /What learners of this lecture find/);
});

const LIVE_PROMPT = "What does `setTimeout` do?";
let liveQuiz: {
  assignmentId: string;
  versionId: string;
  questionId: string;
  wrongOptionId: string;
  rightOptionId: string;
};

await test("a question that repeats a live question of the lecture is replaced", async () => {
  const created = await admin.post<{ id: string }>("/v1/quizzes/complete", {
    title: "Timers",
    questions: [
      {
        questionType: "single_choice",
        prompt: LIVE_PROMPT,
        points: 1,
        options: [
          { text: "Runs code after a delay", isCorrect: true },
          { text: "Stops the program", isCorrect: false },
          { text: "Starts a new thread", isCorrect: false },
        ],
      },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const published = await admin.post<{
    versions: { id: string; publishedAt: string | null }[];
  }>(`/v1/quizzes/${created.body.data!.id}/publish`);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const versionId = published.body.data!.versions.find(
    (version) => version.publishedAt,
  )!.id;
  const attached = await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${lesson(6)}/quiz-assignment`,
    { quizVersionId: versionId },
  );
  assert.equal(attached.status, 201, JSON.stringify(attached.body));

  const question = await flow.database
    .selectFrom("quiz_questions")
    .select("id")
    .where("quiz_version_id", "=", versionId)
    .executeTakeFirstOrThrow();
  const options = await flow.database
    .selectFrom("quiz_question_options")
    .select(["id", "option_text", "is_correct"])
    .where("question_id", "=", question.id)
    .execute();
  liveQuiz = {
    assignmentId: attached.body.data!.id,
    versionId,
    questionId: question.id,
    rightOptionId: options.find((option) => option.is_correct)!.id,
    wrongOptionId: options.find(
      (option) => option.option_text === "Stops the program",
    )!.id,
  };

  quizAnswers.push(
    JSON.stringify({
      title: "Quick check",
      summary: "s",
      questions: [
        quizQuestion(71, "what does SETTIMEOUT do"),
        quizQuestion(72),
        quizQuestion(73),
      ],
    }),
    JSON.stringify({ title: "", summary: "", questions: [quizQuestion(74)] }),
  );
  const before = quizCalls().length;
  const done = await draft(lesson(6));

  assert.equal(done.type, "done", JSON.stringify(done));
  assert.equal(quizCalls().length, before + 2, "one more round");
  assert.match(
    quizCalls().at(-1)!.user,
    /repeats a question this lecture already has/,
  );
  assert.deepEqual(
    done.questions!.map((item) => item.prompt),
    [quizQuestion(72).prompt, quizQuestion(73).prompt, quizQuestion(74).prompt],
  );
});

await test("quiz results alone make a summary: the share who answer wrong and the wrong option picked most", async () => {
  // Six finished attempts on the live question: four wrong, two right.
  const picks = [false, false, false, false, true, true];
  for (const [index, right] of picks.entries()) {
    const attemptId = crypto.randomUUID();
    await flow.database
      .insertInto("quiz_attempts")
      .values({
        id: attemptId,
        assignment_id: liveQuiz.assignmentId,
        quiz_version_id: liveQuiz.versionId,
        user_id: learnerId,
        attempt_number: index + 1,
        status: "graded",
        submitted_at: new Date(),
      })
      .execute();
    await flow.database
      .insertInto("quiz_attempt_answers")
      .values({
        id: crypto.randomUUID(),
        attempt_id: attemptId,
        question_id: liveQuiz.questionId,
        response_value: {
          selectedOptionIds: [
            right ? liveQuiz.rightOptionId : liveQuiz.wrongOptionId,
          ],
        },
        is_correct: right,
      })
      .execute();
  }

  const before = summaryCalls().length;
  const done = await draft(lesson(6));
  assert.equal(done.type, "done", JSON.stringify(done));
  assert.equal(summaryCalls().length, before + 1);
  const summary = summaryCalls().at(-1)!;
  assert.ok(summary.user.includes(LIVE_PROMPT));
  assert.match(summary.user, /67% wrong of 6 answers/);
  assert.match(summary.user, /most picked wrong option: Stops the program/);
  assert.match(quizCalls().at(-1)!.user, /\(Made from quiz results\. It is/);
  assert.match(
    quizCalls().at(-1)!.user,
    /Event loop phases: They think timers always run first\. \(67% answer a related question wrong\)/,
  );
});

await test("the ledger names the feature, where the call came from and the instructions' version", async () => {
  const rows = await flow.database
    .selectFrom("ai_usage")
    .select(["feature", "via", "recipe_version", "status"])
    .where("feature", "in", ["confusion.summary", "quiz.generate"])
    .execute();
  assert.ok(
    rows.some(
      (row) =>
        row.feature === "confusion.summary" &&
        row.status === "ok" &&
        row.via === "app" &&
        row.recipe_version === "confusion-2026-12-25",
    ),
    JSON.stringify(rows),
  );
  assert.ok(
    rows.some(
      (row) =>
        row.feature === "quiz.generate" &&
        row.via === "app" &&
        row.recipe_version === "quiz-2026-12-25",
    ),
    JSON.stringify(rows),
  );
});

// A second writer: the first is near the limit of 20 comments a minute.
const { client: writer } = await signedUpLearner(flow, "meera");
assert.equal((await enrollForFree(writer, course)).status, 200);

await test("the name of the person replied to is removed, also when their own reply is hidden", async () => {
  const {
    client: other,
    learner: otherNames,
    userId: otherId,
  } = await signedUpLearner(flow, "rahul");
  assert.equal((await enrollForFree(other, course)).status, 200);
  const thread = await comment(writer, lesson(8), "What is a stream?");
  await comment(writer, lesson(8), "What is backpressure?");
  await comment(writer, lesson(8), "When do I call pipe?");
  const theirs = await other.post<{ id: string }>(
    `/v1/threads/${thread}/replies`,
    { content: "A stream is a file." },
  );
  assert.equal(theirs.status, 201, JSON.stringify(theirs.body));
  const answer = await writer.post(`/v1/threads/${thread}/replies`, {
    content: "Rahul, that is wrong",
    replyToReplyId: theirs.body.data!.id,
  });
  assert.equal(answer.status, 201, JSON.stringify(answer.body));
  const hidden = await admin.post(
    `/v1/courses/${course.id}/moderation/replies/${theirs.body.data!.id}`,
    { action: "hide" },
  );
  assert.equal(hidden.status, 200, JSON.stringify(hidden.body));
  assert.ok(otherId && otherNames.displayName.includes("rahul"));

  const done = await draft(lesson(8));
  assert.equal(done.type, "done", JSON.stringify(done));
  const summary = summaryCalls().at(-1)!;
  assert.ok(summary.user.includes("[name], that is wrong"), summary.user);
  assert.doesNotMatch(summary.user, /rahul/i);
});

await test("one teacher's work builds at most 40 summaries in 24 hours", async () => {
  const { user_id: adminId } = await flow.database
    .selectFrom("ai_usage")
    .select("user_id")
    .where("feature", "=", "confusion.summary")
    .executeTakeFirstOrThrow();
  const { built } = await flow.database
    .selectFrom("ai_usage")
    .select((eb) => eb.fn.countAll<string>().as("built"))
    .where("feature", "=", "confusion.summary")
    .where("user_id", "=", adminId)
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("ai_usage")
    .values(
      Array.from({ length: 40 - Number(built) }, () => ({
        user_id: adminId,
        feature: "confusion.summary",
        provider: "anthropic",
        model: "flow-cap-test",
        status: "ok" as const,
        error_code: null,
        subject_id: null,
      })),
    )
    .execute();

  await comment(writer, lesson(9), "What is a cluster?");
  await comment(writer, lesson(9), "What is a worker thread?");
  await comment(writer, lesson(9), "When do I fork?");
  const before = summaryCalls().length;
  const done = await draft(lesson(9));
  await flow.database
    .deleteFrom("ai_usage")
    .where("model", "=", "flow-cap-test")
    .execute();

  assert.equal(done.type, "done", JSON.stringify(done));
  assert.equal(summaryCalls().length, before, "no 41st summary call");
});

await test("a course-wide run's spent money includes its summary calls", async () => {
  const run = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }],
  });
  assert.equal((await enrollForFree(writer, run)).status, 200);
  const lessonId = run.lessons[0]!.id;
  for (const content of [
    "What is a module?",
    "What does require cache?",
    "When is exports empty?",
  ]) {
    const made = await writer.post(
      `/v1/courses/${run.id}/lessons/${lessonId}/threads`,
      {
        courseId: run.id,
        lessonId,
        kind: "comment",
        content,
        visibility: "public",
      },
    );
    assert.equal(made.status, 201, JSON.stringify(made.body));
  }
  await flow.database.deleteFrom("ai_usage").execute();

  const started = await admin.post(`/v1/courses/${run.id}/question-jobs`, {
    coding: false,
    questionsPerQuiz: 3,
    types: ["single_choice"],
  });
  assert.equal(started.status, 201, JSON.stringify(started.body));
  type Run = { status: string; spentUsd: number };
  let job: Run | null = null;
  for (let wait = 0; wait < 120; wait += 1) {
    const latest = await admin.get<{ job: Run | null }>(
      `/v1/courses/${run.id}/question-jobs/latest`,
    );
    job = latest.body.data!.job;
    if (job && ["done", "failed", "cancelled"].includes(job.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.equal(job?.status, "done", JSON.stringify(job));

  const rows = await flow.database
    .selectFrom("ai_usage")
    .select(["feature", "cost_usd"])
    .execute();
  assert.ok(rows.some((row) => row.feature === "confusion.summary"));
  const cost = rows.reduce((sum, row) => sum + Number(row.cost_usd), 0);
  // The run shows its spend to four decimals.
  assert.ok(
    Math.abs(job!.spentUsd - cost) <= 0.00005 + 1e-9,
    `spent ${job!.spentUsd}, the calls cost ${cost}`,
  );
});

// The administrator above has used the 15 drafts one person gets in 10 minutes.
const { client: second, userId: secondId } = await signedUpLearner(
  flow,
  "tara",
);
await flow.database
  .insertInto("user_roles")
  .columns(["user_id", "role_id"])
  .expression((eb) =>
    eb
      .selectFrom("roles")
      .select((select) => [
        select.val(secondId).$castTo<string>().as("user_id"),
        "id as role_id",
      ])
      .where("name", "=", "admin"),
  )
  .execute();
const draftBySecond = (lessonId: string, extra?: object) =>
  draft(lessonId, extra, second);

await test("the do-not-repeat list names each question once, with long ones in full", async () => {
  const long = `${"A long story about a slow server. ".repeat(15)}What fixes it?`;
  assert.ok(long.length > 500);
  const done = await draftBySecond(lesson(6), {
    // The editor shows the published question too, so it sends it along.
    existingPrompts: [LIVE_PROMPT, long],
  });
  assert.equal(done.type, "done", JSON.stringify(done));
  const { user } = quizCalls().at(-1)!;
  assert.ok(user.includes(long), "the long question is not cut");
  const list = user.slice(user.indexOf("# What to write"));
  assert.equal(list.split(LIVE_PROMPT).length - 1, 1, list);
});

await test("code that may print another order with require than with import is kept, with a warning", async () => {
  const code =
    "```js\nPromise.resolve().then(() => console.log('a'));\nprocess.nextTick(() => console.log('b'));\n```";
  quizAnswers.push(
    JSON.stringify({
      title: "Quick check",
      summary: "s",
      questions: [
        quizQuestion(81, `What does this code print?\n\n${code}`),
        quizQuestion(82),
        quizQuestion(83),
      ],
    }),
  );
  const before = quizCalls().length;
  const done = await draftBySecond(lesson(1));
  assert.equal(done.type, "done", JSON.stringify(done));
  assert.equal(quizCalls().length, before + 1, "nothing is asked again");
  assert.deepEqual(
    done.questions!.map((item) => item.prompt.split("?")[0]),
    [
      "What does this code print",
      "What does step 82 of this lecture do",
      "What does step 83 of this lecture do",
    ],
  );
  assert.match(
    JSON.stringify(done.warnings),
    /Question 1: .*CommonJS \(require\) or an ES module/u,
  );
});

await test("a comment hidden after the summary was made no longer counts", async () => {
  assert.equal((await draftBySecond(lesson(8))).type, "done");
  assert.match(quizCalls().at(-1)!.user, /find confusing/);

  const thread = await flow.database
    .selectFrom("learning_threads")
    .select("id")
    .where("lesson_id", "=", lesson(8))
    .where("plain_text", "=", "When do I call pipe?")
    .executeTakeFirstOrThrow();
  const hidden = await admin.post(
    `/v1/courses/${course.id}/moderation/threads/${thread.id}`,
    { action: "hide" },
  );
  assert.equal(hidden.status, 200, JSON.stringify(hidden.body));

  // Two comments are left: too few for a summary, so the old one goes too.
  assert.equal((await draftBySecond(lesson(8))).type, "done");
  assert.doesNotMatch(quizCalls().at(-1)!.user, /find confusing/);
  assert.equal(
    await flow.database
      .selectFrom("lesson_confusion_summaries")
      .select("lesson_id")
      .where("lesson_id", "=", lesson(8))
      .executeTakeFirst(),
    undefined,
  );
});

// Last: it fills the teacher's allowance for the next ten minutes.
await test("summary calls do not use up the teacher's own allowance of 20 calls in 10 minutes", async () => {
  const mine = await flow.database
    .selectFrom("ai_usage")
    .select(["id", "feature", "user_id"])
    // The first drafts are the administrator's, later ones a second person's.
    .orderBy("created_at")
    .execute();
  const adminId = mine.find((row) => row.feature === "quiz.generate")!.user_id!;
  const summaries = mine.filter(
    (row) => row.feature === "confusion.summary" && row.user_id === adminId,
  ).length;
  const others = mine.filter(
    (row) => row.feature !== "confusion.summary" && row.user_id === adminId,
  ).length;
  assert.ok(summaries >= 1, "the teacher has summary calls in the ledger");
  assert.ok(others < 19, `the earlier cases made ${others} calls`);
  // Top the teacher's own calls up to 19 of the 20 allowed.
  await flow.database
    .insertInto("ai_usage")
    .values(
      Array.from({ length: 19 - others }, () => ({
        user_id: adminId,
        feature: "quiz.generate",
        provider: "anthropic",
        model: "flow-test",
        status: "ok" as const,
        error_code: null,
        subject_id: null,
      })),
    )
    .execute();

  const done = await draft(lesson(1));
  assert.equal(done.type, "done", JSON.stringify(done));
});

setAiProviderForTests(null);
await flow.close();
