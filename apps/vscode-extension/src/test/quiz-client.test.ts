import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { ApiError, WrongAccountError } from "../api.ts";
import { createQuizController } from "../quiz-client.ts";
import type { QuestionCode } from "../quiz-model.ts";
import type { QuizStripModel } from "../quiz-strip-html.ts";

const SITE = "https://a.example.com";
const uid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ASSIGNMENT = uid(1);
const COURSE = uid(2);
const LESSON = uid(3);
const ATTEMPT = uid(4);
const Q1 = uid(11);
const Q2 = uid(12);
const OPT = (q: number, o: number) => uid(q * 100 + o);
/** The learner's history, asked for this quiz only. */
const HISTORY = `GET /me/quizzes/history?assignmentId=${ASSIGNMENT}`;

const assignment = (over: Record<string, unknown> = {}) => ({
  id: ASSIGNMENT,
  quizId: uid(5),
  quizVersionId: uid(6),
  courseId: COURSE,
  lessonId: LESSON,
  required: false,
  passPercentage: 50,
  maxAttempts: 2,
  timeLimitSeconds: null,
  shuffleQuestions: false,
  shuffleOptions: false,
  feedbackMode: "after_submit",
  availableFrom: null,
  availableUntil: null,
  quizTitle: "Quiz",
  ...over,
});
const mine = (over: Record<string, unknown> = {}) => ({
  assignments: [
    {
      id: ASSIGNMENT,
      courseId: COURSE,
      lessonId: LESSON,
      quizTitle: "Quiz",
      lessonTitle: "Lesson",
      courseTitle: "Course",
      maxAttempts: 2,
      passPercentage: 50,
      availableFrom: null,
      availableUntil: null,
      activeAttemptId: null,
      attemptCount: 0,
      latestAttemptStatus: null,
      bestScore: null,
      latestPassed: null,
      ...over,
    },
  ],
});
const question = (id: string, n: number, prompt = `Q${n}`) => ({
  id,
  questionType: "single_choice",
  prompt,
  points: 1,
  importance: 1,
  options: [1, 2].map((o) => ({ id: OPT(n, o), text: `opt${o}` })),
});
const attempt = (over: Record<string, unknown> = {}) => ({
  id: ATTEMPT,
  attemptNumber: 1,
  status: "in_progress",
  expiresAt: null,
  serverNow: "2026-12-19T00:00:00.000Z",
  questions: [
    question(Q1, 1, "What?\n```js\nconsole.log(1)\n```"),
    question(Q2, 2),
  ],
  answers: {},
  passPercentage: 50,
  lastTry: null,
  ...over,
});
const result = (over: Record<string, unknown> = {}) => ({
  attemptId: ATTEMPT,
  attemptNumber: 1,
  score: 1,
  maxScore: 2,
  percentage: 50,
  passPercentage: 50,
  previousAttempt: null,
  passed: true,
  status: "graded",
  feedbackMode: "after_submit",
  answers: [
    {
      questionId: Q1,
      prompt: "What?",
      selectedOptionTexts: ["opt1"],
      correctOptionTexts: ["opt1"],
      isCorrect: true,
      pointsAwarded: 1,
      explanation: null,
      pickedOptionFeedback: [],
      importance: 1,
    },
  ],
  ...over,
});
const historyEntry = (over: Record<string, unknown> = {}) => ({
  id: uid(40),
  attemptNumber: 1,
  status: "graded",
  score: 66.6,
  passed: true,
  submittedAt: "2026-12-18T00:00:00.000Z",
  ...over,
});

/** What every page of the panel is drawn with. */
const look = { title: "Quiz", mac: false, logo: "<svg></svg>" };

type Reply = unknown | (() => unknown | Promise<unknown>);

function setup(routes: Record<string, Reply> = {}) {
  const table = new Map<string, Reply>(
    Object.entries({
      [`GET /courses/${COURSE}/quiz-assignments`]: [assignment()],
      "GET /me/quizzes": mine(),
      [HISTORY]: [],
      [`POST /quiz-assignments/${ASSIGNMENT}/attempts`]: attempt(),
      [`PUT /quiz-attempts/${ATTEMPT}/answers`]: { saved: true },
      [`POST /quiz-attempts/${ATTEMPT}/submit`]: result(),
      ...routes,
    }),
  );
  const calls: { key: string; body?: unknown; account?: string }[] = [];
  const run = async (
    key: string,
    schema: z.ZodType,
    body: unknown,
    account: string | undefined,
  ) => {
    calls.push({ key, body, account });
    if (!table.has(key)) throw new ApiError(404, `no route ${key}`);
    const reply = table.get(key);
    const value = typeof reply === "function" ? await reply() : reply;
    return schema.parse(value);
  };
  const api = {
    get: (_s: string, path: string, schema: z.ZodType, account?: string) =>
      run(`GET ${path}`, schema, undefined, account),
    post: (
      _s: string,
      path: string,
      schema: z.ZodType,
      body?: unknown,
      account?: string,
    ) => run(`POST ${path}`, schema, body, account),
    put: (
      _s: string,
      path: string,
      body: unknown,
      schema: z.ZodType,
      account?: string,
    ) => run(`PUT ${path}`, schema, body, account),
  };
  const state = { account: "asha" as string | undefined, slowWho: false };
  const rendered: QuizStripModel[] = [];
  const written: string[][] = [];
  const ran: { code: QuestionCode; file: string }[] = [];
  const opened: string[] = [];
  const controller = createQuizController({
    api: api as never,
    who: async () => {
      // A real account check takes a moment (the secret store).
      if (state.slowWho) await new Promise((r) => setImmediate(r));
      return state.account;
    },
    render: (m) => void rendered.push(m),
    terminal: { write: (lines) => void written.push(lines) },
    runCode: async (code, file) => void ran.push({ code, file }),
    openWebsite: (url) => void opened.push(url),
    mac: false,
    logo: "<svg></svg>",
  });
  const open = (title?: string) =>
    controller.open({
      ...(title ? { title } : {}),
      site: SITE,
      courseId: COURSE,
      lessonId: LESSON,
      assignmentId: ASSIGNMENT,
    });
  const last = () => rendered[rendered.length - 1]!;
  const lastQuestion = () => {
    const m = last();
    assert.equal(m.kind, "question");
    return m as Extract<QuizStripModel, { kind: "question" }>;
  };
  const count = (key: string) => calls.filter((c) => c.key === key).length;
  return {
    table,
    calls,
    state,
    rendered,
    written,
    ran,
    opened,
    controller,
    open,
    last,
    lastQuestion,
    count,
  };
}

const START = `POST /quiz-assignments/${ASSIGNMENT}/attempts`;
const PUT = `PUT /quiz-attempts/${ATTEMPT}/answers`;
const SUBMIT = `POST /quiz-attempts/${ATTEMPT}/submit`;
const RESULT = `GET /quiz-attempts/${ATTEMPT}/result`;

describe("quiz controller: opening", () => {
  it("titles each page with the quiz's own title, before it is read with the lesson's", async () => {
    const t = setup({
      [`GET /courses/${COURSE}/quiz-assignments`]: [
        assignment({ quizTitle: "Arrays quiz" }),
      ],
    });
    await t.open("Lesson 3 quiz");
    assert.equal(t.last().title, "Arrays quiz");
    assert.equal(t.last().mac, false);
    assert.equal(t.last().logo, "<svg></svg>");
    const early = setup({
      [`GET /courses/${COURSE}/quiz-assignments`]: () => {
        throw new ApiError(0, "offline");
      },
    });
    await early.open("Lesson 3 quiz");
    assert.equal(early.last().title, "Lesson 3 quiz");
    const bare = setup();
    bare.state.account = undefined;
    await bare.open();
    assert.equal(bare.last().title, "Quiz");
  });

  it("says whether a question was reached", async () => {
    assert.equal(await setup().open(), true);
    const past = setup({
      "GET /me/quizzes": mine({ attemptCount: 1, latestPassed: true }),
    });
    assert.equal(await past.open(), false);
  });

  it("resumes the attempt in progress with its saved answers and never starts another", async () => {
    const t = setup({
      "GET /me/quizzes": mine({ activeAttemptId: ATTEMPT, attemptCount: 1 }),
      [`GET /quiz-attempts/${ATTEMPT}`]: attempt({
        answers: { [Q1]: { selectedOptionIds: [OPT(1, 2)] } },
      }),
    });
    await t.open();
    assert.equal(t.count(START), 0);
    const m = t.lastQuestion();
    assert.equal(m.session.attemptId, ATTEMPT);
    assert.deepEqual(m.session.answers[Q1]?.selectedOptionIds, [OPT(1, 2)]);
    assert.equal(m.canRun, true);
  });

  it("starts an attempt once when none is in progress", async () => {
    const t = setup();
    await t.open();
    assert.equal(t.count(START), 1);
    assert.equal(t.lastQuestion().session.attemptId, ATTEMPT);
  });

  it("does not spend an attempt just because a quiz that was already taken is opened", async () => {
    const t = setup({
      "GET /me/quizzes": mine({
        attemptCount: 1,
        latestAttemptStatus: "graded",
        bestScore: 66.6,
        latestPassed: true,
      }),
    });
    await t.open();
    assert.equal(t.count(START), 0);
    assert.deepEqual(t.last(), {
      kind: "message",
      ...look,
      text: "You have already taken this quiz. Your best score is 67%. Your last try passed.",
      retry: true,
    });
  });

  it("Try again on that message starts the next attempt", async () => {
    const t = setup({
      "GET /me/quizzes": mine({ attemptCount: 1, latestPassed: false }),
    });
    await t.open();
    assert.equal(t.count(START), 0);
    await t.controller.handle({ type: "retry" });
    assert.equal(t.count(START), 1);
    assert.equal(t.lastQuestion().session.attemptId, ATTEMPT);
    await t.controller.handle({ type: "retry" }); // a question is on screen now
    assert.equal(t.count(START), 1);
  });

  it("offers no Try again, and starts nothing, when the attempts are used up", async () => {
    const t = setup({
      "GET /me/quizzes": mine({
        attemptCount: 2,
        latestAttemptStatus: "graded",
        bestScore: 20,
        latestPassed: false,
      }),
    });
    await t.open();
    assert.deepEqual(t.last(), {
      kind: "message",
      ...look,
      text: "You have used all your attempts for this quiz. Your best score is 20%. Your last try did not pass.",
    });
    await t.controller.handle({ type: "retry" });
    assert.equal(t.count(START), 0);
  });

  /** A quiz taken twice: the newest try (attempt 2) first, as the server lists them. */
  const finishedQuiz = (over: Record<string, unknown> = {}) =>
    setup({
      "GET /me/quizzes": mine({
        attemptCount: 2,
        latestAttemptStatus: "graded",
        bestScore: 66.6,
        latestPassed: false,
      }),
      [HISTORY]: [
        historyEntry({
          id: uid(42),
          attemptNumber: 2,
          score: 20,
          passed: false,
        }),
        historyEntry({ id: uid(41), attemptNumber: 1, score: 66.6 }),
      ],
      [`GET /quiz-attempts/${uid(42)}/result`]: result({
        attemptId: uid(42),
        attemptNumber: 2,
        percentage: 20,
        passed: false,
      }),
      ...over,
    });
  const post = (t: ReturnType<typeof setup>) =>
    t.calls.filter((c) => c.key.startsWith("POST "));

  it("a finished quiz shows its past attempts on open and makes no POST", async () => {
    const t = finishedQuiz();
    await t.open();
    assert.deepEqual(post(t), []);
    const m = t.last();
    assert.equal(m.kind, "result");
    const shown = m as Extract<QuizStripModel, { kind: "result" }>;
    assert.equal(shown.result.attemptId, uid(42), "the newest try");
    assert.deepEqual(shown.history, [
      { attemptId: uid(41), label: "Attempt 1: 67%, passed" },
    ]);
    assert.equal(shown.canRetry, false, "both attempts are used");
    // An older try can be looked at from there.
    t.table.set(
      `GET /quiz-attempts/${uid(41)}/result`,
      result({ attemptId: uid(41) }),
    );
    await t.controller.handle({ type: "view", attemptId: uid(41) });
    assert.equal(
      (t.last() as { result: { attemptId: string } }).result.attemptId,
      uid(41),
    );
    assert.deepEqual(post(t), []);
  });

  it("a finished quiz with attempts left offers Try again, and only that press starts one", async () => {
    const t = finishedQuiz({
      "GET /me/quizzes": mine({ attemptCount: 1, latestPassed: true }),
      [HISTORY]: [historyEntry({ id: uid(41), attemptNumber: 1 })],
      [`GET /quiz-attempts/${uid(41)}/result`]: result({
        attemptId: uid(41),
      }),
    });
    await t.open();
    assert.deepEqual(post(t), []);
    assert.equal(
      (t.last() as Extract<QuizStripModel, { kind: "result" }>).canRetry,
      true,
    );
    await t.controller.handle({ type: "retry" });
    assert.equal(t.count(START), 1);
    assert.equal(t.lastQuestion().session.attemptId, ATTEMPT);
  });

  it("a finished quiz whose past attempts cannot be read still starts nothing", async () => {
    const t = finishedQuiz({
      [HISTORY]: () => {
        throw new ApiError(500, "boom");
      },
    });
    await t.open();
    assert.deepEqual(post(t), []);
    assert.equal(t.last().kind, "message");
  });

  it("every call is made for the account that opened it", async () => {
    const t = setup();
    await t.open();
    assert.ok(t.calls.length >= 4);
    assert.ok(t.calls.every((c) => c.account === "asha"));
  });

  it("says plainly when all attempts are used", async () => {
    const t = setup({
      [START]: () => {
        throw new ApiError(409, "x", "MAX_ATTEMPTS_REACHED");
      },
    });
    await t.open();
    assert.deepEqual(t.last(), {
      kind: "message",
      ...look,
      text: "You have used all your attempts for this quiz.",
    });
  });

  it("says plainly when the quiz is not open", async () => {
    const t = setup({
      [START]: () => {
        throw new ApiError(403, "x", "QUIZ_NOT_AVAILABLE");
      },
    });
    await t.open();
    assert.deepEqual(t.last(), {
      kind: "message",
      ...look,
      text: "This quiz is not open right now.",
    });
  });

  it("explains that a quiz needs the internet when there is no network", async () => {
    const t = setup({
      "GET /me/quizzes": () => {
        throw new ApiError(0, "Could not reach");
      },
    });
    await t.open();
    assert.deepEqual(t.last(), {
      kind: "message",
      ...look,
      text: "Quizzes need the internet. Your saved answers are kept on ProCodrr.",
    });
  });

  it("sends a timed quiz to the website and starts nothing", async () => {
    const t = setup({
      [`GET /courses/${COURSE}/quiz-assignments`]: [
        assignment({ timeLimitSeconds: 600 }),
      ],
    });
    await t.open();
    assert.deepEqual(t.last(), {
      kind: "message",
      ...look,
      text: "This quiz is timed. Open it on the website.",
      website: true,
    });
    assert.equal(t.count(START), 0);
    await t.controller.handle({ type: "website" });
    assert.deepEqual(t.opened, [SITE]);
  });

  it("opens the page it was given when the quiz must go to the website", async () => {
    const t = setup({
      [`GET /courses/${COURSE}/quiz-assignments`]: [
        assignment({ timeLimitSeconds: 600 }),
      ],
    });
    await t.controller.open({
      site: SITE,
      courseId: COURSE,
      lessonId: LESSON,
      assignmentId: ASSIGNMENT,
      pageUrl: `${SITE}/learn/c/lecture-1?view=quiz`,
    });
    await t.controller.handle({ type: "website" });
    assert.deepEqual(t.opened, [`${SITE}/learn/c/lecture-1?view=quiz`]);
  });

  it("sends a quiz outside its open dates to the website", async () => {
    const t = setup({
      [`GET /courses/${COURSE}/quiz-assignments`]: [
        assignment({ availableUntil: "2020-01-01T00:00:00.000Z" }),
      ],
    });
    await t.open();
    const m = t.last();
    assert.equal(m.kind, "message");
    assert.equal((m as { website?: boolean }).website, true);
    assert.equal(t.count(START), 0);
  });

  it("renders nothing when the account changes while the quiz is opening", async () => {
    const t = setup();
    t.table.set("GET /me/quizzes", () => {
      t.state.account = "binu";
      return mine();
    });
    await t.open();
    assert.equal(t.rendered.length, 0);
  });

  it("asks to sign in when nobody is signed in", async () => {
    const t = setup();
    t.state.account = undefined;
    await t.open();
    assert.equal(t.last().kind, "message");
    assert.equal(t.calls.length, 0);
  });

  it("lists this quiz's past attempts in plain words, asking the server for this quiz only", async () => {
    const t = setup({
      [HISTORY]: [
        historyEntry({ id: uid(41), attemptNumber: 1, score: 66.6 }),
        historyEntry({
          id: uid(42),
          attemptNumber: 2,
          score: 20,
          passed: false,
        }),
        historyEntry({
          id: uid(43),
          attemptNumber: 3,
          status: "in_progress",
          score: 0,
          passed: false,
        }),
      ],
    });
    await t.open();
    assert.equal(t.count(HISTORY), 1);
    assert.deepEqual(t.lastQuestion().history, [
      { attemptId: uid(41), label: "Attempt 1: 67%, passed" },
      { attemptId: uid(42), label: "Attempt 2: 20%, not passed" },
      { attemptId: uid(43), label: "Attempt 3: in progress" },
    ]);
  });

  it("still opens when the past attempts cannot be read", async () => {
    const t = setup({
      [HISTORY]: () => {
        throw new ApiError(500, "boom");
      },
    });
    await t.open();
    assert.deepEqual(t.lastQuestion().history, []);
  });
});

describe("quiz controller: answering", () => {
  it("shows a pick at once, then saves that question", async () => {
    const t = setup();
    await t.open();
    let release!: () => void;
    t.table.set(
      PUT,
      () =>
        new Promise((r) => {
          release = () => r({ saved: true });
        }),
    );
    const before = t.rendered.length;
    const done = t.controller.handle({ type: "pick", n: 2 });
    await new Promise((r) => setImmediate(r));
    const painted = t.lastQuestion();
    assert.ok(t.rendered.length > before);
    assert.deepEqual(painted.session.answers[Q1]?.selectedOptionIds, [
      OPT(1, 2),
    ]);
    assert.equal(painted.saving, true);
    release();
    await done;
    assert.equal(t.lastQuestion().saving, false);
    const put = t.calls.find((c) => c.key === PUT)!;
    assert.equal(put.account, "asha");
    assert.deepEqual(put.body, {
      answers: [
        {
          questionId: Q1,
          responseValue: { selectedOptionIds: [OPT(1, 2)] },
        },
      ],
    });
  });

  it("says Saved only once the pick is saved, and not on another question", async () => {
    const t = setup();
    await t.open();
    assert.ok(!t.lastQuestion().saved);
    let release!: () => void;
    t.table.set(
      PUT,
      () =>
        new Promise((r) => {
          release = () => r({ saved: true });
        }),
    );
    const done = t.controller.handle({ type: "pick", n: 2 });
    await new Promise((r) => setImmediate(r));
    assert.ok(!t.lastQuestion().saved);
    release();
    await done;
    assert.equal(t.lastQuestion().saved, true);
    await t.controller.handle({ type: "next" });
    assert.ok(!t.lastQuestion().saved);
  });

  it("does not say Saved when the save fails", async () => {
    const t = setup();
    await t.open();
    t.table.set(PUT, () => {
      throw new ApiError(0, "Could not reach");
    });
    await t.controller.handle({ type: "pick", n: 1 });
    assert.ok(!t.lastQuestion().saved);
  });

  it("keeps the pick and says so when the save fails", async () => {
    const t = setup();
    await t.open();
    t.table.set(PUT, () => {
      throw new ApiError(0, "Could not reach");
    });
    await t.controller.handle({ type: "pick", n: 1 });
    const m = t.lastQuestion();
    assert.equal(m.notice, "Not saved yet. Check your internet.");
    assert.equal(m.saving, false);
    assert.deepEqual(m.session.answers[Q1]?.selectedOptionIds, [OPT(1, 1)]);
  });

  it("tries a failed save again on submit and does not submit while it still fails", async () => {
    const t = setup();
    await t.open();
    const PUT = `PUT /quiz-attempts/${ATTEMPT}/answers`;
    const SUBMIT = `POST /quiz-attempts/${ATTEMPT}/submit`;
    t.table.set(PUT, () => {
      throw new ApiError(0, "Could not reach");
    });
    await t.controller.handle({ type: "pick", n: 1 }); // Q1: fails
    t.table.set(PUT, { saved: true });
    await t.controller.handle({ type: "next" });
    await t.controller.handle({ type: "pick", n: 1 }); // Q2: saves
    assert.equal(
      t.lastQuestion().notice,
      "Not saved yet. Check your internet.",
    );
    // Still offline for Q1 at submit: nothing is submitted.
    t.table.set(PUT, () => {
      throw new ApiError(0, "Could not reach");
    });
    await t.controller.handle({ type: "submit" });
    assert.equal(t.calls.filter((c) => c.key === SUBMIT).length, 0);
    assert.equal(
      t.lastQuestion().notice,
      "Not saved yet. Check your internet.",
    );
    // Back online: submit saves Q1 first, then submits.
    t.table.set(PUT, { saved: true });
    const before = t.calls.length;
    await t.controller.handle({ type: "submit" });
    const after = t.calls.slice(before, before + 2); // then the history reloads
    assert.deepEqual(
      after.map((c) => c.key),
      [PUT, SUBMIT],
    );
    assert.deepEqual(after[0]!.body, {
      answers: [
        {
          questionId: Q1,
          responseValue: { selectedOptionIds: [OPT(1, 1)] },
        },
      ],
    });
    assert.equal(t.last().kind, "result");
  });

  it("a submit right behind a pick goes out after that pick's save, even when the account check is slow", async () => {
    const t = setup({ [START]: attempt({ questions: [question(Q1, 1)] }) });
    await t.open();
    t.state.slowWho = true;
    await Promise.all([
      t.controller.handle({ type: "pick", n: 2 }),
      t.controller.handle({ type: "submit" }),
    ]);
    assert.deepEqual(
      t.calls.map((c) => c.key).filter((k) => k === PUT || k === SUBMIT),
      [PUT, SUBMIT],
    );
  });

  it("a save refused for another account, before the repaint's account check ends, leaves no unhandled rejection", async () => {
    const t = setup();
    await t.open();
    t.state.slowWho = true;
    t.table.set(PUT, () => {
      throw new WrongAccountError(SITE);
    });
    const loose: unknown[] = [];
    const catcher = (e: unknown) => void loose.push(e);
    process.on("unhandledRejection", catcher);
    try {
      await t.controller.handle({ type: "pick", n: 2 });
      await new Promise((r) => setImmediate(r)); // node reports a loose rejection by now
    } finally {
      process.off("unhandledRejection", catcher);
    }
    assert.deepEqual(loose, []);
  });

  it("drops the save's answer when the account changed meanwhile", async () => {
    const t = setup();
    await t.open();
    let paintedAtSwitch = -1;
    t.table.set(PUT, () => {
      t.state.account = "binu";
      paintedAtSwitch = t.rendered.length;
      return { saved: true };
    });
    await t.controller.handle({ type: "pick", n: 1 });
    assert.ok(paintedAtSwitch > 0);
    // The pick was drawn while the account was still right (the save is queued
    // before that check ends); the repaint after the save is dropped.
    assert.equal(t.lastQuestion().saving, true);
    const drawn = t.rendered.length;
    await t.controller.handle({ type: "next" });
    assert.equal(t.rendered.length, drawn);
  });

  it("drops a failed save's notice when the account changed meanwhile", async () => {
    const t = setup();
    await t.open();
    t.table.set(PUT, () => {
      t.state.account = "binu";
      throw new ApiError(0, "Could not reach");
    });
    await t.controller.handle({ type: "pick", n: 1 });
    assert.ok(
      t.rendered.every((m) => m.kind !== "question" || m.notice === undefined),
    );
  });

  it("saves typed text for a written question", async () => {
    const t = setup({
      "GET /me/quizzes": mine({ activeAttemptId: ATTEMPT }),
      [`GET /quiz-attempts/${ATTEMPT}`]: attempt({
        questions: [
          { ...question(Q1, 1), questionType: "short_answer", options: [] },
        ],
      }),
    });
    await t.open();
    await t.controller.handle({ type: "text", value: "my idea" });
    assert.equal(t.lastQuestion().session.answers[Q1]?.textResponse, "my idea");
    assert.deepEqual(t.calls.find((c) => c.key === PUT)!.body, {
      answers: [
        {
          questionId: Q1,
          responseValue: { selectedOptionIds: [], textResponse: "my idea" },
        },
      ],
    });
  });

  it("moves between questions without calling the server", async () => {
    const t = setup();
    await t.open();
    const calls = t.calls.length;
    await t.controller.handle({ type: "next" });
    assert.equal(t.lastQuestion().session.index, 1);
    await t.controller.handle({ type: "back" });
    assert.equal(t.lastQuestion().session.index, 0);
    assert.equal(t.calls.length, calls);
  });

  it("current() is the open question's code, and runs it under the name Question 1.js", async () => {
    const t = setup();
    assert.equal(t.controller.current(), null);
    await t.open();
    assert.equal(t.controller.current()?.code, "console.log(1)");
    await t.controller.handle({ type: "run" });
    assert.equal(t.ran.length, 1);
    assert.equal(t.ran[0]!.file, "Question 1.js");
    await t.controller.handle({ type: "next" });
    assert.equal(t.controller.current(), null);
    t.controller.close();
    assert.equal(t.controller.current(), null);
  });
});

describe("quiz controller: submitting", () => {
  it("asks once before submitting with gaps, then submits with allowIncomplete", async () => {
    const t = setup();
    await t.open();
    await t.controller.handle({ type: "next" });
    await t.controller.handle({ type: "submit" });
    assert.equal(t.lastQuestion().confirming, true);
    assert.equal(t.count(SUBMIT), 0);
    await t.controller.handle({ type: "submit" });
    assert.equal(t.count(SUBMIT), 1);
    assert.deepEqual(t.calls.find((c) => c.key === SUBMIT)!.body, {
      allowIncomplete: true,
    });
    assert.equal(t.last().kind, "result");
  });

  it("a pick, a move or typing cancels the confirmation", async () => {
    const t = setup();
    await t.open();
    await t.controller.handle({ type: "next" });
    await t.controller.handle({ type: "submit" });
    await t.controller.handle({ type: "pick", n: 1 });
    assert.equal(t.lastQuestion().confirming, false);
    await t.controller.handle({ type: "submit" });
    assert.equal(t.lastQuestion().confirming, true);
    await t.controller.handle({ type: "back" });
    assert.equal(t.lastQuestion().confirming, false);
    assert.equal(t.count(SUBMIT), 0);
  });

  it("submits straight away, with no extra flag, when everything is answered", async () => {
    const t = setup();
    await t.open();
    await t.controller.handle({ type: "pick", n: 1 });
    await t.controller.handle({ type: "next" });
    await t.controller.handle({ type: "pick", n: 2 });
    await t.controller.handle({ type: "submit" });
    assert.equal(t.count(SUBMIT), 1);
    assert.equal(t.calls.find((c) => c.key === SUBMIT)!.body, undefined);
  });

  it("shows the result and writes its lines to the terminal", async () => {
    const t = setup();
    await t.open();
    await t.controller.handle({ type: "pick", n: 1 });
    await t.controller.handle({ type: "next" });
    await t.controller.handle({ type: "pick", n: 1 });
    await t.controller.handle({ type: "submit" });
    const m = t.last();
    assert.equal(m.kind, "result");
    assert.equal((m as { canRetry: boolean }).canRetry, true);
    assert.equal(t.written.length, 1);
    assert.match(t.written[0]![0]!, /^Score: 1 \/ 2 \(50%\) - Passed$/);
  });

  it("offers no retry when the attempts are used up", async () => {
    const t = setup({
      [SUBMIT]: result({ attemptNumber: 2 }),
    });
    await t.open();
    await t.controller.handle({ type: "next" });
    await t.controller.handle({ type: "submit" });
    await t.controller.handle({ type: "submit" });
    assert.equal((t.last() as { canRetry: boolean }).canRetry, false);
  });

  it("keeps the answers and says so when the submit does not go through", async () => {
    const t = setup({
      [SUBMIT]: () => {
        throw new ApiError(0, "Could not reach");
      },
    });
    await t.open();
    await t.controller.handle({ type: "next" });
    await t.controller.handle({ type: "submit" });
    await t.controller.handle({ type: "submit" });
    const m = t.lastQuestion();
    assert.equal(m.notice, "Not submitted yet. Check your internet.");
    assert.equal(t.written.length, 0);
  });

  it("drops a submit's result when the account changed meanwhile", async () => {
    const t = setup({
      [SUBMIT]: () => {
        t.state.account = "binu";
        return result();
      },
    });
    await t.open();
    await t.controller.handle({ type: "next" });
    await t.controller.handle({ type: "submit" });
    const painted = t.rendered.length;
    await t.controller.handle({ type: "submit" });
    assert.equal(t.rendered.length, painted);
    assert.equal(t.written.length, 0);
  });

  it("while the written answers are checked, says so and looks again on request", async () => {
    const t = setup({
      [SUBMIT]: result({ beingChecked: true, answers: undefined }),
    });
    await t.open();
    await t.controller.handle({ type: "next" });
    await t.controller.handle({ type: "submit" });
    await t.controller.handle({ type: "submit" });
    assert.deepEqual(t.last(), {
      kind: "message",
      ...look,
      text: "Your written answers are being checked. Look again in a minute.",
      refresh: true,
    });
    t.table.set(RESULT, result());
    await t.controller.handle({ type: "refresh" });
    assert.equal(t.last().kind, "result");
    assert.equal(t.written.length, 1);
  });

  it("starts a new attempt from a result when attempts remain", async () => {
    const t = setup();
    await t.open();
    await t.controller.handle({ type: "next" });
    await t.controller.handle({ type: "submit" });
    await t.controller.handle({ type: "submit" });
    t.table.set(START, attempt({ id: uid(5), attemptNumber: 2 }));
    await t.controller.handle({ type: "retry" });
    assert.equal(t.count(START), 2);
    const m = t.lastQuestion();
    assert.equal(m.session.attemptId, uid(5));
    assert.equal(m.session.index, 0);
    assert.deepEqual(m.session.answers, {});
  });

  it("looks at a past attempt, and goes back to the one in progress", async () => {
    const t = setup({
      [HISTORY]: [
        historyEntry({ id: uid(41), attemptNumber: 1 }),
        historyEntry({
          id: ATTEMPT,
          attemptNumber: 2,
          status: "in_progress",
        }),
      ],
      [`GET /quiz-attempts/${uid(41)}/result`]: result({
        attemptId: uid(41),
      }),
    });
    await t.open();
    // The attempt on screen is never in the list of the others.
    const offered = () => {
      const m = t.last();
      return "history" in m ? m.history.map((h) => h.attemptId) : [];
    };
    assert.deepEqual(offered(), [uid(41)]);
    await t.controller.handle({ type: "view", attemptId: uid(41) });
    assert.equal(t.last().kind, "result");
    assert.deepEqual(offered(), [ATTEMPT]);
    await t.controller.handle({ type: "view", attemptId: ATTEMPT });
    assert.equal(t.last().kind, "question");
  });
});

describe("quiz controller: closing", () => {
  it("drops replies that arrive after close", async () => {
    const t = setup();
    let release!: () => void;
    t.table.set(
      "GET /me/quizzes",
      () =>
        new Promise((r) => {
          release = () => r(mine());
        }),
    );
    const opening = t.open();
    await new Promise((r) => setImmediate(r));
    t.controller.close();
    release();
    await opening;
    assert.equal(t.rendered.length, 0);
  });

  it("a quiz closed while it is being read starts no attempt", async () => {
    const t = setup({
      "GET /me/quizzes": () => {
        t.controller.close();
        return mine();
      },
    });
    assert.equal(await t.open(), false);
    assert.equal(t.count(START), 0);
    assert.equal(t.rendered.length, 0);
  });

  it("ignores messages when no quiz is open", async () => {
    const t = setup();
    await t.controller.handle({ type: "next" });
    assert.equal(t.rendered.length, 0);
  });
});

describe("an answer is never dropped", () => {
  const PUT = `PUT /quiz-attempts/${ATTEMPT}/answers`;
  const written = attempt({
    questions: [
      { ...question(Q1, 1), questionType: "short_answer", options: [] },
    ],
  });

  it("text sent right before the quiz is closed still reaches the site", async () => {
    const t = setup({
      [`POST /quiz-assignments/${ASSIGNMENT}/attempts`]: written,
    });
    await t.open();
    t.state.slowWho = true;
    const sent = t.controller.handle({ type: "text", value: "my idea" });
    t.controller.close(); // "All lessons", handled before the account check ends
    await sent;
    const puts = t.calls.filter((c) => c.key === PUT);
    assert.equal(puts.length, 1);
    assert.match(JSON.stringify(puts[0]!.body), /my idea/);
    assert.equal(puts[0]!.account, "asha");
  });

  it("a quiz that was left is not drawn back by a late redraw", async () => {
    const t = setup();
    await t.open();
    t.state.slowWho = true;
    const picked = t.controller.handle({ type: "pick", n: 1 });
    t.controller.close();
    const drawn = t.rendered.length;
    await picked;
    assert.equal(t.rendered.length, drawn);
    assert.equal(t.count(PUT), 1); // and the pick is still saved
  });

  it("Submit pressed right before leaving still submits, with the answer before it", async () => {
    const t = setup({
      [`POST /quiz-assignments/${ASSIGNMENT}/attempts`]: written,
    });
    await t.open();
    t.state.slowWho = true;
    const sent = Promise.all([
      t.controller.handle({ type: "text", value: "my idea" }),
      t.controller.handle({ type: "submit" }),
    ]);
    t.controller.close();
    await sent;
    assert.deepEqual(
      t.calls.slice(-2).map((c) => c.key),
      [PUT, `POST /quiz-attempts/${ATTEMPT}/submit`],
    );
  });

  it("a pick right after Next is for the next question", async () => {
    const t = setup();
    await t.open();
    t.state.slowWho = true;
    await Promise.all([
      t.controller.handle({ type: "next" }),
      t.controller.handle({ type: "pick", n: 1 }),
    ]);
    const { answers } = t.lastQuestion().session;
    assert.deepEqual(Object.keys(answers), [Q2]);
  });

  it("submitted somewhere else: a pick, or Submit, shows the result", async () => {
    const closed = () => {
      throw new ApiError(
        409,
        "This Quiz attempt is no longer active.",
        "ATTEMPT_NOT_ACTIVE",
      );
    };
    for (const submit of [false, true]) {
      const t = setup({
        [`GET /quiz-attempts/${ATTEMPT}/result`]: result(),
      });
      await t.open();
      if (submit) {
        t.table.set(PUT, () => {
          throw new ApiError(0, "Could not reach");
        });
        await t.controller.handle({ type: "pick", n: 1 });
      }
      t.table.set(PUT, closed);
      await t.controller.handle(
        submit ? { type: "submit" } : { type: "pick", n: 1 },
      );
      assert.equal(t.last().kind, "result");
    }
  });

  it("submitted somewhere else and the result cannot be read: says so, without blaming the internet", async () => {
    const t = setup({
      [PUT]: () => {
        throw new ApiError(409, "closed", "ATTEMPT_NOT_ACTIVE");
      },
      [`GET /quiz-attempts/${ATTEMPT}/result`]: () => {
        throw new ApiError(500, "down");
      },
    });
    await t.open();
    await t.controller.handle({ type: "pick", n: 1 });
    assert.equal(
      t.lastQuestion().notice,
      "This quiz was already submitted. Open it again to see the result.",
    );
  });

  it("Look again on a result already shown does not list it in the terminal twice", async () => {
    const past = uid(40);
    const t = setup({
      [HISTORY]: [historyEntry()],
      [`GET /quiz-attempts/${ATTEMPT}/result`]: result(),
      [`GET /quiz-attempts/${past}/result`]: () => {
        throw new ApiError(0, "Could not reach");
      },
    });
    await t.open();
    await t.controller.handle({ type: "submit" });
    await t.controller.handle({ type: "submit" }); // yes, with gaps
    assert.equal(t.written.length, 1);
    await t.controller.handle({ type: "view", attemptId: past });
    const m = t.last();
    assert.ok(m.kind === "message" && m.refresh);
    await t.controller.handle({ type: "refresh" });
    assert.equal(t.last().kind, "result");
    assert.equal(t.written.length, 1);
  });

  it("offline, a past attempt does not take the question away", async () => {
    const past = uid(40);
    const offline = () => {
      throw new ApiError(0, "Could not reach");
    };
    const t = setup({
      [HISTORY]: [historyEntry()],
      [`GET /quiz-attempts/${past}/result`]: offline,
    });
    await t.open();
    await t.controller.handle({ type: "view", attemptId: past });
    assert.equal(t.lastQuestion().notice, "Past attempts need the internet.");
    t.table.set(PUT, offline);
    await t.controller.handle({ type: "pick", n: 1 });
    await t.controller.handle({ type: "view", attemptId: past });
    const m = t.lastQuestion();
    assert.equal(m.notice, "Not saved yet. Check your internet.");
    assert.deepEqual(m.session.answers[Q1]?.selectedOptionIds, [OPT(1, 1)]);
  });
});
