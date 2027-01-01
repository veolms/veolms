/**
 * The course before Day 1 as the challenge's first stage, the quick check that
 * skips it, and what the server keeps back: closed hints, the answer on mock
 * and final days, and every kind of help while a quick check runs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  AssignmentChallengeResponse,
  ChallengeBasicsResponse,
  ChallengeDefinitionInput,
  ChallengeMeResponse,
  ChallengeQuickCheckResponse,
  CodingHintsResponse,
  CodingLesson,
  ImportChallengeResponse,
  SubmitCodingResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient, FlowResponse } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { clearAllCaches } from "@veolms/api-core";
import { createLab, editorTokenFor } from "./setup/flow-labs.ts";
import { createTestClock } from "./setup/test-clock.ts";

const { setCodeCheckRunnerForTests } =
  await import("../../src/modules/coding-practice/check/check-runner.ts");
const { inProcessRunner } =
  await import("../../src/modules/coding-practice/check/in-process-runner.ts");

// Our server really runs the learner's code here.
setCodeCheckRunnerForTests(inProcessRunner);

// The real time, plus the days a test moves it: passes are timed by the server.
let ahead = 0;
const clock = {
  ...createTestClock(),
  now: () => new Date(Date.now() + ahead),
};
const flow = await startFlowApp({ clock });
const admin = await signedInAdmin(flow);

const before = await createCourse(flow, {
  title: "Before the climb",
  pricing: "free",
  lessons: [{}, {}, {}],
});
const [steps, sums, moreSums] = before.lessons.map((lesson) => lesson.id) as [
  string,
  string,
  string,
];
const main = await createCourse(flow, { pricing: "free", lessons: [{}, {}] });
const [day1, day2] = main.lessons.map((lesson) => lesson.id) as [
  string,
  string,
];

const HINTS = ["Read it twice.", "Add them up.", "Return a plus b."];
async function lab(
  course: typeof main,
  lessonId: string,
  title: string,
  settings: Record<string, unknown> = {},
) {
  const { exerciseId, assignmentId } = await createLab(
    flow,
    admin,
    course,
    lessonId,
    title,
  );
  await flow.database
    .updateTable("coding_exercise_versions")
    .set({
      hints: JSON.stringify(
        HINTS.map((body, i) => ({
          id: `h${i + 1}`,
          body,
          unlockAfterFailedSubmits: i * 2,
        })),
      ),
    })
    .where("exercise_id", "=", exerciseId)
    .execute();
  await flow.database
    .updateTable("coding_assignments")
    .set({ solution_policy: "always", ...settings })
    .where("id", "=", assignmentId)
    .execute();
  return assignmentId;
}
const stepLabs = [
  await lab(before, steps, "Step one"),
  await lab(before, steps, "Step two"),
  await lab(before, steps, "Step three"),
];
const sumLabs = [
  await lab(before, sums, "Sum one"),
  await lab(before, sums, "Sum two"),
  await lab(before, moreSums, "Sum three"),
];
const FIRST = await lab(main, day1, "Climb one");
const FINAL = await lab(main, day2, "Climb two");

const SLUG = "first-stage-flow";
const clip = (from: number) => ({ from, to: from + 60 });

function definition(
  courseId = before.id,
  change: Partial<NonNullable<ChallengeDefinitionInput["prerequisite"]>> = {},
): ChallengeDefinitionInput {
  return {
    slug: SLUG,
    title: "First stage flow",
    intro: "Intro",
    whyPatterns: "Why",
    howADay: [{ title: "Solve", minutes: 30, body: "Solve." }],
    settings: { solvesToFind: 1 },
    prerequisite: {
      courseId,
      groups: [
        { key: "steps", name: "First steps", icon: "code" },
        { key: "sums", name: "Sums", icon: "hash" },
      ],
      dayPlan: [
        { day: 1, lessonId: steps, groupKey: "steps" },
        { day: 2, lessonId: sums, groupKey: "sums" },
        { day: 4, lessonId: moreSums, groupKey: "sums" },
      ],
      questions: [...stepLabs, ...sumLabs].map((assignmentId, i) => ({
        assignmentId,
        quickCheck: true,
        homework: i === 2,
        idea: clip(100 * i),
        answerAt: 1000 + i,
      })),
      ...change,
    },
    phases: [
      {
        key: "p1",
        title: "Phase one",
        fromDay: 1,
        toDay: 2,
        projectKey: "pr",
      },
    ],
    projects: [{ key: "pr", name: "Project", description: "d" }],
    patterns: [
      {
        key: "aa",
        phaseKey: "p1",
        name: "Two Pointers",
        group: "Start here",
        meaning: "m",
        whenToUse: "w",
        example: "e",
        realWork: "r",
        icon: "arrows-inward",
      },
    ],
    parts: [
      {
        key: "inbox",
        projectKey: "pr",
        name: "The inbox",
        shortName: "Inbox",
        icon: "tray",
        job: "Takes parcels in.",
        worksText: "Parcels come in.",
      },
    ],
    dayPlan: [
      { day: 1, kind: "learn", lessonId: day1 },
      { day: 2, kind: "final", lessonId: day2 },
    ],
    items: [
      {
        day: 1,
        position: 1,
        assignmentId: FIRST,
        patternKey: "aa",
        partKey: "inbox",
        type: "core",
      },
      {
        day: 2,
        position: 1,
        assignmentId: FINAL,
        patternKey: "aa",
        type: "core",
      },
    ],
  };
}

function ok<T>(response: FlowResponse<T>): T {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}
function refused(response: FlowResponse, status: number, code?: string) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  if (code) assert.equal(response.body.error?.code, code);
}

const staffPath = `/v1/courses/${main.id}/challenge`;
const upload = async (file: ChallengeDefinitionInput) =>
  ok(await admin.put<ImportChallengeResponse>(staffPath, { definition: file }));
const publish = async () =>
  ok(await admin.post<ImportChallengeResponse>(`${staffPath}/publish`));
const messages = (response: ImportChallengeResponse) =>
  response.report.errors.map((error) => error.message).join("\n");

const labUrl = (id: string) => `/v1/coding-assignments/${id}`;
const openLab = (client: FlowClient, id: string) =>
  client.get<CodingLesson>(labUrl(id));
const solution = (client: FlowClient, id: string) =>
  client.post(`${labUrl(id)}/solution`);
const me = async (client: FlowClient) =>
  ok(await client.get<ChallengeMeResponse>(`/v1/challenges/${SLUG}/me`));
const basics = async (client: FlowClient) =>
  ok(
    await client.get<ChallengeBasicsResponse>(`/v1/challenges/${SLUG}/basics`),
  );
const checkUrl = `/v1/challenges/${SLUG}/quick-check`;
const quickCheck = async (client: FlowClient) =>
  ok(await client.get<ChallengeQuickCheckResponse>(checkUrl));
const startCheck = async (client: FlowClient) =>
  ok(await client.post<ChallengeQuickCheckResponse>(checkUrl));
const finishCheck = async (client: FlowClient) =>
  ok(await client.post<ChallengeQuickCheckResponse>(`${checkUrl}/finish`));

const RIGHT = "function sum(a, b) {\n  return a + b;\n}\n";
const WRONG = "function sum(a, b) {\n  return a - b;\n}\n";

/** A submit whose browser claims every test passed. */
async function solve(client: FlowClient, id: string, code = RIGHT) {
  const { exercise } = ok(await openLab(client, id));
  const cases = exercise.tests.format === "cases" ? exercise.tests.cases : [];
  return ok(
    await client.post<SubmitCodingResponse>(`${labUrl(id)}/submissions`, {
      attemptId: crypto.randomUUID(),
      versionId: exercise.versionId,
      suiteHash: exercise.suiteHash,
      files: [{ path: "index.js", content: code }],
      results: cases.map((one) => ({ id: one.id, passed: true, ms: 1 })),
    }),
  );
}

async function newLearner() {
  const learner = await signedUpLearner(flow);
  ok(await enrollForFree(learner.client, main));
  return learner.client;
}

const allQuestions = (stage: ChallengeBasicsResponse) =>
  stage.groups.flatMap((group) =>
    group.lessons.flatMap((lesson) => lesson.questions),
  );

await test("staff cannot upload a first course that is gone or empty, nor publish while it is not published", async () => {
  const empty = await createCourse(flow, { pricing: "free", lessons: [{}] });
  const emptyFile = definition(empty.id, {
    groups: [{ key: "steps", name: "First steps" }],
    dayPlan: [{ day: 1, lessonId: empty.lessons[0]!.id, groupKey: "steps" }],
    questions: [],
  });
  const noQuestions = await upload(emptyFile);
  assert.equal(noQuestions.saved, false);
  assert.match(messages(noQuestions), /no questions/);

  const missing = await upload(definition(crypto.randomUUID()));
  assert.equal(missing.saved, false);
  assert.match(messages(missing), /does not exist/);

  const setCourse = (values: { status: "draft" | "published" }) =>
    flow.database
      .updateTable("courses")
      .set(values)
      .where("id", "=", before.id)
      .execute();
  await setCourse({ status: "draft" });
  assert.equal((await upload(definition())).saved, true);
  const early = await publish();
  assert.equal(early.saved, false);
  assert.match(messages(early), /not published/);

  await setCourse({ status: "published" });
  const done = await publish();
  assert.equal(done.saved, true, messages(done));
});

await test("the first stage shows every question open, and a pass there counts here at once", async () => {
  const client = await newLearner(); // joined the main course only
  const stage = await basics(client);
  assert.equal(stage.open, true);
  assert.deepEqual([stage.passed, stage.total, stage.days], [0, 6, 4]);
  assert.deepEqual(
    stage.groups.map((group) => [group.name, group.total]),
    [
      ["First steps", 3],
      ["Sums", 3],
    ],
  );
  const [first] = allQuestions(stage);
  assert.deepEqual(first!.idea, clip(0));
  assert.equal(first!.answerAt, 1000);

  // Nothing here waits its turn, and the answer may be seen at any time.
  ok(await openLab(client, sumLabs[2]!));
  ok(await solution(client, sumLabs[2]!));
  refused(await openLab(client, FIRST), 409, "CHALLENGE_PREREQUISITE_REQUIRED");

  for (const id of [...stepLabs, ...sumLabs]) await solve(client, id);
  assert.deepEqual((await basics(client)).passed, 6);
  assert.equal((await me(client)).prerequisite!.met, true);
  assert.equal((await quickCheck(client)).status, "not_needed");
  ok(await openLab(client, FIRST));
});

await test("a day starts at the learner's own midnight, also for somebody who only codes", async () => {
  // 20:00 in London is 01:30 of the next day in India.
  const evening = new Date();
  evening.setUTCHours(20, 0, 0, 0);
  const dayAfter = new Date(evening.getTime() + 86_400_000);
  const inIndia = dayAfter.toISOString().slice(0, 10);
  ahead = evening.getTime() - Date.now();
  try {
    const home = await newLearner();
    const opened = ok(
      await home.get<ChallengeMeResponse>(
        `/v1/challenges/${SLUG}/me?timeZone=Asia/Calcutta`,
      ),
    );
    assert.equal(opened.today, inIndia);

    // A shared link opens a problem before the challenge's own page.
    const problem = await newLearner();
    ok(
      await problem.get<CodingLesson>(
        `${labUrl(stepLabs[0]!)}?timeZone=Asia/Kolkata`,
      ),
    );
    assert.equal((await me(problem)).today, inIndia);

    // Known once, it is not changed by another device.
    ok(await home.get(`/v1/challenges/${SLUG}/me?timeZone=Etc/UTC`));
    assert.equal((await me(home)).today, inIndia);
  } finally {
    ahead = 0;
  }
});

await test("one count everywhere: a part owns its days, the days after it are the finish", async () => {
  const client = await newLearner();
  const { sections } = await me(client);
  assert.deepEqual(
    sections.map((s) => [
      s.part?.shortName ?? null,
      s.fromDay,
      s.toDay,
      s.passed,
      s.total,
    ]),
    [
      ["Inbox", 1, 1, 0, 1],
      [null, 2, 2, 0, 1],
    ],
  );
});

await test("a first course that loses its questions stays closed for learners, and staff are told why", async () => {
  const client = await newLearner();
  const setDeleted = (deleted_at: Date | null) =>
    flow.database
      .updateTable("coding_exercises")
      .set({ deleted_at })
      .where("id", "in", (query) =>
        query
          .selectFrom("coding_assignments")
          .select("exercise_id")
          .where("course_id", "=", before.id),
      )
      .execute();
  await setDeleted(new Date());
  try {
    const learner = (await me(client)).prerequisite!;
    assert.deepEqual([learner.met, learner.problem], [false, null]);
    refused(
      await openLab(client, FIRST),
      409,
      "CHALLENGE_PREREQUISITE_REQUIRED",
    );
    assert.equal((await me(admin)).prerequisite!.problem, "no_questions");
  } finally {
    await setDeleted(null);
  }
});

await test("a running quick check tells its questions only once started, gives no help on them anywhere, and opens Day 1 when all pass", async () => {
  const client = await newLearner();
  const ready = await quickCheck(client);
  assert.equal(ready.status, "ready");
  assert.equal(ready.running, null);
  assert.deepEqual(
    ready.topics.map((topic) => topic.name),
    ["First steps", "Sums"],
  );
  assert.ok(!JSON.stringify(ready).includes("one"), "no question is named");

  const { running } = await startCheck(client);
  const drawn = running!.questions.map((question) => question.assignmentId);
  assert.equal(drawn.length, 2);
  assert.ok(stepLabs.includes(drawn[0]!) && sumLabs.includes(drawn[1]!));

  for (const id of drawn) {
    const lab = ok(await openLab(client, id));
    assert.deepEqual(lab.exercise.hints, []);
    assert.equal(lab.state.solutionAvailable, false);
    assert.equal(lab.quickCheck!.slug, SLUG);
    assert.deepEqual(
      ok(await client.get<CodingHintsResponse>(`${labUrl(id)}/hints`)).hints,
      [],
    );
    refused(await solution(client, id), 409, "CHALLENGE_QUICK_CHECK_RUNNING");
    const shown = allQuestions(await basics(client)).find(
      (question) => question.assignmentId === id,
    )!;
    assert.deepEqual(
      [shown.inQuickCheck, shown.idea, shown.answerAt],
      [true, null, null],
    );
  }
  // Another question of the course keeps its help.
  const other = stepLabs.find((id) => !drawn.includes(id))!;
  ok(await solution(client, other));

  // The browser says it passed, our server says no.
  assert.equal((await solve(client, drawn[0]!, WRONG)).passed, false);
  let now = await quickCheck(client);
  assert.deepEqual(
    now.running!.questions.map((q) => [q.state, q.tries]),
    [
      ["not_yet", 1],
      ["not_yet", 0],
    ],
  );
  await solve(client, drawn[0]!);
  refused(await openLab(client, FIRST), 409, "CHALLENGE_PREREQUISITE_REQUIRED");
  // They can leave and come back: the same check goes on.
  now = await startCheck(client);
  assert.deepEqual(
    now.running!.questions.map((q) => q.state),
    ["passed", "not_yet"],
  );

  await solve(client, drawn[1]!);
  assert.equal((await quickCheck(client)).status, "passed");
  ok(await openLab(client, FIRST));
  assert.equal(ok(await openLab(client, drawn[0]!)).quickCheck, undefined);
  const stage = await basics(client);
  assert.deepEqual([stage.open, stage.passed], [true, 2]);
  refused(await client.post(checkUrl), 409, "CHALLENGE_QUICK_CHECK_CLOSED");
});

await test("a pass from before the check does not count, and a missed topic says which days to watch", async () => {
  const client = await newLearner();
  for (const id of [...stepLabs, ...sumLabs.slice(0, 2)])
    await solve(client, id);
  const { running } = await startCheck(client);
  const [step, sum] = running!.questions.map((q) => q.assignmentId) as [
    string,
    string,
  ];
  assert.equal(sum, sumLabs[2], "a question not passed yet is preferred");
  assert.deepEqual(
    running!.questions.map((q) => q.state),
    ["not_yet", "not_yet"],
  );
  await solve(client, step);

  const done = await finishCheck(client);
  assert.equal(done.status, "tomorrow");
  assert.deepEqual(done.missed, [
    { groupKey: "sums", name: "Sums", days: [2, 4] },
  ]);
  refused(await client.post(checkUrl), 409, "CHALLENGE_QUICK_CHECK_CLOSED");
  refused(await openLab(client, FIRST), 409, "CHALLENGE_PREREQUISITE_REQUIRED");
  ok(await solution(client, sum));

  try {
    ahead = 25 * 60 * 60_000;
    assert.equal((await quickCheck(client)).status, "ready");
    const again = (await startCheck(client)).running!.questions;
    assert.ok(
      again.every((q) => q.assignmentId !== step && q.assignmentId !== sum),
      "a new try draws other questions",
    );
  } finally {
    ahead = 0;
  }
});

/** As staff deleting these labs, or bringing them back. */
const setDeleted = (ids: string[], deleted: boolean) =>
  flow.database
    .updateTable("coding_exercises")
    .set({ deleted_at: deleted ? new Date() : null })
    .where("id", "in", (db) =>
      db
        .selectFrom("coding_assignments")
        .select("exercise_id")
        .where("id", "in", ids),
    )
    .execute();
const askedNow = async (client: FlowClient) =>
  (await quickCheck(client)).running!.questions.map((q) => q.assignmentId);

await test("a question staff take away during a check is swapped, a topic with none left is left out, and an empty check costs no day", async () => {
  const client = await newLearner();
  const other = await newLearner();
  await startCheck(other);
  const [step, sum] = (await startCheck(client)).running!.questions.map(
    (q) => q.assignmentId,
  ) as [string, string];
  try {
    await setDeleted([step], true);
    const [swapped, kept, ...more] = await askedNow(client);
    assert.ok(stepLabs.includes(swapped!) && swapped !== step);
    assert.deepEqual([kept, more], [sum, []]);
    assert.deepEqual(await askedNow(client), [swapped, sum], "it stays");
    assert.deepEqual(ok(await openLab(client, swapped!)).exercise.hints, []);

    await setDeleted(stepLabs, true);
    assert.deepEqual(await askedNow(client), [sum]);
    await solve(client, sum);
    assert.equal((await quickCheck(client)).status, "passed");
    ok(await openLab(client, FIRST));

    await setDeleted(sumLabs, true);
    assert.equal((await quickCheck(other)).status, "unavailable");
  } finally {
    await setDeleted([...stepLabs, ...sumLabs], false);
  }
  assert.equal((await quickCheck(other)).status, "ready", "the day is theirs");
});

await test("finishing a check whose question was just taken away asks the new one, instead of failing the learner on it", async () => {
  const client = await newLearner();
  const [step, sum] = (await startCheck(client)).running!.questions.map(
    (q) => q.assignmentId,
  ) as [string, string];
  await solve(client, sum);
  try {
    await setDeleted([step], true);
    const answer = await finishCheck(client);
    assert.equal(answer.status, "running");
    const [swapped, kept] = answer.running!.questions;
    assert.ok(
      stepLabs.includes(swapped!.assignmentId) &&
        swapped!.assignmentId !== step,
    );
    assert.deepEqual([kept!.assignmentId, kept!.state], [sum, "passed"]);
    assert.equal((await finishCheck(client)).status, "tomorrow", "seen now");
  } finally {
    await setDeleted([step], false);
  }
});

await test("the wait after a missed check cannot be skipped by choosing another time zone", async () => {
  const { client, userId } = await signedUpLearner(flow);
  ok(await enrollForFree(client, main));
  // The day changes 25 hours sooner in the second zone than in the first.
  const live = async (time_zone: string) => {
    await flow.database
      .deleteFrom("user_learning_settings")
      .where("user_id", "=", userId)
      .execute();
    await flow.database
      .insertInto("user_learning_settings")
      .values({ user_id: userId, time_zone })
      .execute();
  };
  await live("Pacific/Pago_Pago");
  await startCheck(client);
  const { status, nextTryAt } = await finishCheck(client);
  assert.equal(status, "tomorrow");
  await live("Pacific/Kiritimati");
  const later = await quickCheck(client);
  assert.deepEqual([later.status, later.nextTryAt], ["tomorrow", nextTryAt]);
  refused(await client.post(checkUrl), 409, "CHALLENGE_QUICK_CHECK_CLOSED");
});

await test("finishing minutes before midnight does not open the next try minutes later", async () => {
  const client = await newLearner();
  const minute = 60_000;
  const day = 24 * 60 * minute;
  try {
    ahead = day - (Date.now() % day) - 10 * minute;
    await startCheck(client);
    const finished = Date.now() + ahead;
    const { status, nextTryAt } = await finishCheck(client);
    assert.equal(status, "tomorrow");
    const opens = Date.parse(nextTryAt!);
    assert.ok(
      Math.abs(opens - finished - 8 * 60 * minute) < minute,
      "it names the moment, 8 hours on, not only a day that begins sooner",
    );
    ahead += 20 * minute;
    assert.equal((await quickCheck(client)).status, "tomorrow");
    ahead += 9 * 60 * minute;
    assert.equal((await quickCheck(client)).status, "ready");
  } finally {
    ahead = 0;
  }
});

await test("a learner who loses the course during a check keeps the check's questions", async () => {
  const { client, userId } = await signedUpLearner(flow);
  ok(await enrollForFree(client, main));
  const asked = (await startCheck(client)).running!.questions.map(
    (q) => q.assignmentId,
  );
  await solve(client, asked[0]!);
  const access = (access_type: "everyone" | "restricted") =>
    flow.database
      .updateTable("course_access_rules")
      .set({ access_type })
      .where("course_id", "=", before.id)
      .execute();
  try {
    await access("restricted");
    clearAllCaches();
    assert.notEqual((await openLab(client, asked[1]!)).status, 200, userId);
    assert.deepEqual(await askedNow(client), asked);
  } finally {
    await access("everyone");
    clearAllCaches();
  }
});

await test("a free preview does not pass for having the first course", async () => {
  const stage = async (client: FlowClient) => {
    clearAllCaches();
    return {
      open: (await basics(client)).open,
      check: await quickCheck(client),
    };
  };
  const price = (pricing_type: "free" | "paid") => {
    const price = pricing_type === "paid" ? 499 : 0;
    return flow.database
      .updateTable("course_pricing")
      .set({ pricing_type, price, sale_price: price })
      .where("course_id", "=", before.id)
      .execute();
  };
  const preview = (is_preview: boolean, ids: string[]) =>
    flow.database
      .updateTable("course_lessons")
      .set({ is_preview })
      .where("id", "in", ids)
      .execute();
  const client = await newLearner();
  const holder = await signedUpLearner(flow);
  ok(await enrollForFree(holder.client, main));
  ok(await enrollForFree(holder.client, before));
  try {
    await price("paid");
    await preview(true, [steps]);
    const without = await stage(client);
    assert.equal(without.open, false);
    // One topic has no question they may open, so no check is offered.
    assert.equal(without.check.status, "unavailable");
    assert.equal((await openLab(client, stepLabs[0]!)).status, 200);
    assert.notEqual((await openLab(client, sumLabs[0]!)).status, 200);
    assert.equal((await stage(holder.client)).open, true);
    // Nothing but previews: nobody needs the course for them.
    await preview(true, [steps, sums, moreSums]);
    assert.equal((await stage(client)).open, true);
  } finally {
    await price("free");
    await preview(false, [steps, sums, moreSums]);
    clearAllCaches();
  }
});

await test("the extension cannot ask about a question of a running check, on the lesson or on the question", async () => {
  const client = await newLearner();
  const [drawn] = (await startCheck(client)).running!.questions;
  const { editor, token } = await editorTokenFor(flow, client);
  const ask = (url: string, place: object = {}) =>
    editor.request(
      "POST",
      url,
      { kind: "question", content: RIGHT, visibility: "public", ...place },
      { authorization: `Bearer ${token}` },
    );
  refused(
    await ask(`${labUrl(drawn!.assignmentId)}/threads`),
    409,
    "DISCUSSION_CLOSED",
  );
  refused(
    await ask(`/v1/courses/${before.id}/lessons/${steps}/threads`, {
      courseId: before.id,
      lessonId: steps,
    }),
    409,
    "ASK_ABOUT_QUESTION",
  );
});

await test("a problem or a quick check question with a second copy is refused at upload", async () => {
  const copies = [
    { of: FIRST, course: main.id, lesson: day2, path: "/items/0/" },
    {
      of: stepLabs[1]!,
      course: before.id,
      lesson: sums,
      path: "/prerequisite/questions/1/",
    },
  ];
  for (const copy of copies) {
    const id = crypto.randomUUID();
    const { exercise_id, exercise_version_id } = await flow.database
      .selectFrom("coding_assignments")
      .select(["exercise_id", "exercise_version_id"])
      .where("id", "=", copy.of)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("coding_assignments")
      .values({
        id,
        exercise_id,
        exercise_version_id,
        course_id: copy.course,
        lesson_id: copy.lesson,
      })
      .execute();
    const { saved, report } = await upload(definition());
    assert.equal(saved, false);
    assert.deepEqual(
      report.errors.map((error) => [
        error.path,
        /second place/.test(error.message),
      ]),
      [[`${copy.path}assignmentId`, true]],
    );
    await flow.database
      .deleteFrom("coding_assignments")
      .where("id", "=", id)
      .execute();
  }
  const { saved, report } = await upload(definition());
  assert.equal(saved, true, JSON.stringify(report));
});

await test("a check cannot be started from two windows at once", async () => {
  const client = await newLearner();
  const answers = await Promise.all([startCheck(client), startCheck(client)]);
  const drawn = answers.map((answer) =>
    answer.running!.questions.map((question) => question.assignmentId),
  );
  assert.deepEqual(drawn[0], drawn[1]);
});

await test("a closed hint never leaves the server; a failed submit opens the next one", async () => {
  const client = await newLearner();
  const [id] = stepLabs as [string];
  const { exercise } = ok(await openLab(client, id));
  assert.deepEqual(
    exercise.hints.map((hint) => hint.unlockAfterFailedSubmits),
    [0, 2, 4],
  );
  assert.equal(exercise.hints[0]!.body, HINTS[0]);
  const text = JSON.stringify(exercise.hints);
  assert.ok(!text.includes(HINTS[1]!) && !text.includes(HINTS[2]!));

  await solve(client, id, WRONG);
  await solve(client, id, WRONG);
  const { hints } = ok(
    await client.get<CodingHintsResponse>(`${labUrl(id)}/hints`),
  );
  assert.equal(hints[1]!.body, HINTS[1]);
  assert.ok(!JSON.stringify(hints).includes(HINTS[2]!));

  await solve(client, id);
  assert.deepEqual(
    ok(await openLab(client, id)).exercise.hints.map((hint) => hint.body),
    HINTS,
  );
});

await test("on the final day the answer waits for a pass, even in a lab that always shows it", async () => {
  const client = await newLearner();
  for (const id of [...stepLabs, ...sumLabs]) await solve(client, id);
  assert.equal(ok(await openLab(client, FIRST)).state.solutionAvailable, true);
  await solve(client, FIRST);
  assert.equal(ok(await openLab(client, FINAL)).state.solutionAvailable, false);
  refused(await solution(client, FINAL), 403, "CODING_SOLUTION_LOCKED");
  assert.equal((await solve(client, FINAL)).state.solutionAvailable, true);
  ok(await solution(client, FINAL));
});

await test("the header names the lesson that teaches the pattern", async () => {
  const client = await newLearner();
  const { challenge } = ok(
    await client.get<AssignmentChallengeResponse>(`${labUrl(FINAL)}/challenge`),
  );
  assert.equal(challenge!.ideaLesson!.lessonId, day1);
});

await flow.close();
