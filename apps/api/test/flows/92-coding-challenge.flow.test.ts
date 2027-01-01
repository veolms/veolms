/**
 * The coding challenge: staff import one file that lays a course's labs out
 * over days and phases; learners solve them in order, name a hidden pattern
 * before some of them, and move on to the next phase. A pass counts only on
 * the word of our server's own run.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  AssignmentChallengeResponse,
  ChallengeDefinitionInput,
  ChallengeMeResponse,
  ChallengePatternsResponse,
  CodingLesson,
  ImportChallengeResponse,
  StaffChallengeResponse,
  SubmitCodingResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient, FlowResponse } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { createLab } from "./setup/flow-labs.ts";

const { setCodeCheckRunnerForTests } =
  await import("../../src/modules/coding-practice/check/check-runner.ts");
const { inProcessRunner } =
  await import("../../src/modules/coding-practice/check/in-process-runner.ts");
const { createCodingRewardSource } =
  await import("../../src/modules/coding-practice/challenge/coding-reward-source.service.ts");

// Our server really runs the learner's code here.
setCodeCheckRunnerForTests(inProcessRunner);

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const course = await createCourse(flow, {
  pricing: "free",
  lessons: [{}, {}, {}],
});
const [day1, day2, day3] = course.lessons.map((lesson) => lesson.id) as [
  string,
  string,
  string,
];
const first = await createLab(flow, admin, course, day1, "Add the pair");
const hidden = await createLab(flow, admin, course, day2, "Add once more");
const later = await createLab(flow, admin, course, day3, "Add at the end");
const A = first.assignmentId;
const B = hidden.assignmentId;
const C = later.assignmentId;

/** The pattern of B, which hides it. No title or statement says it. */
const SECRET = "Sliding Window";
// The lab's topic would give it away too, if a list showed it.
const tagged = await admin.patch(`/v1/coding-exercises/${hidden.exerciseId}`, {
  topics: [SECRET],
});
assert.equal(tagged.status, 200, JSON.stringify(tagged.body));

const SLUG = "flow-challenge";

function definition(
  title = "Flow challenge",
  secondPhaseKey = "p2",
): ChallengeDefinitionInput {
  const pattern = (key: string, name: string, phaseKey = "p1") => ({
    key,
    phaseKey,
    name,
    group: "Start here",
    meaning: "m",
    whenToUse: "w",
    example: "e",
    realWork: "r",
  });
  return {
    slug: SLUG,
    title,
    intro: "Intro",
    whyPatterns: "Why",
    howADay: [{ title: "Solve", minutes: 30, body: "Solve the day's labs." }],
    settings: { solvesToFind: 1 },
    phases: [
      {
        key: "p1",
        title: "Phase one",
        fromDay: 1,
        toDay: 2,
        projectKey: "pr1",
      },
      {
        key: secondPhaseKey,
        title: "Phase two",
        fromDay: 3,
        toDay: 3,
        projectKey: "pr2",
        unlock: { minPatternsFound: 1 },
      },
    ],
    projects: [
      { key: "pr1", name: "First project", description: "d" },
      { key: "pr2", name: "Second project", description: "d" },
    ],
    patterns: [
      pattern("aa", "Two Pointers"),
      pattern("bb", SECRET),
      pattern("cc", "Hash Map"),
      pattern("dd", "Prefix Sum", secondPhaseKey),
    ],
    parts: [],
    dayPlan: [
      { day: 1, kind: "learn", lessonId: day1 },
      { day: 2, kind: "review", lessonId: day2 },
      { day: 3, kind: "learn", lessonId: day3 },
    ],
    items: [
      { day: 1, position: 1, assignmentId: A, patternKey: "aa", type: "core" },
      {
        day: 2,
        position: 1,
        assignmentId: B,
        patternKey: "bb",
        type: "interview",
        hidePattern: true,
      },
      { day: 3, position: 1, assignmentId: C, patternKey: "dd", type: "core" },
    ],
  };
}

const staffPath = `/v1/courses/${course.id}/challenge`;

function ok<T>(response: FlowResponse<T>): T {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}

function refused(response: FlowResponse, status: number, code?: string) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  if (code) assert.equal(response.body.error?.code, code);
}

const details = (response: FlowResponse) =>
  (response.body.error as { details: Record<string, unknown> }).details;

const importFile = async (file: unknown) =>
  ok(await admin.put<ImportChallengeResponse>(staffPath, { definition: file }));
const storedFile = async () =>
  ok(await admin.get<StaffChallengeResponse>(staffPath));
const home = async (client: FlowClient) =>
  ok(await client.get<ChallengeMeResponse>(`/v1/challenges/${SLUG}/me`));
const labUrl = (id: string) => `/v1/coding-assignments/${id}`;
const openLab = (client: FlowClient, id: string) =>
  client.get<CodingLesson>(labUrl(id));
const header = async (client: FlowClient, id: string) =>
  ok(await client.get<AssignmentChallengeResponse>(`${labUrl(id)}/challenge`))
    .challenge!;
const pick = (client: FlowClient, patternKey: string, reason?: string) =>
  client.post(`${labUrl(B)}/pattern-pick`, {
    patternKey,
    reason: reason ?? "The window slides over the values one at a time.",
  });
const startPhaseTwo = (client: FlowClient) =>
  client.post(`/v1/challenges/${SLUG}/phases/p2/start`);

const RIGHT = "function sum(a, b) {\n  return a + b;\n}\n";
const WRONG = "function sum(a, b) {\n  return a - b;\n}\n";

/** A submit as the website sends it: the browser claims every test passed. */
function send(
  client: FlowClient,
  id: string,
  exercise: CodingLesson["exercise"],
  code: string,
) {
  assert.equal(exercise.tests.format, "cases");
  const cases = exercise.tests.format === "cases" ? exercise.tests.cases : [];
  return client.post<SubmitCodingResponse>(`${labUrl(id)}/submissions`, {
    attemptId: crypto.randomUUID(),
    versionId: exercise.versionId,
    suiteHash: exercise.suiteHash,
    files: [{ path: "index.js", content: code }],
    results: cases.map((one) => ({ id: one.id, passed: true, ms: 1 })),
  });
}

async function solve(client: FlowClient, id: string, code = RIGHT) {
  const { exercise } = ok(await openLab(client, id));
  const answer = ok(await send(client, id, exercise, code));
  // Fail here, saying what our server found, not at the next locked door.
  if (code === RIGHT)
    assert.equal(answer.passed, true, JSON.stringify(answer.check));
  return answer;
}

async function newLearner() {
  const learner = await signedUpLearner(flow);
  const joined = await enrollForFree(learner.client, course);
  ok(joined);
  return learner;
}

/** Every object in an answer that describes this lab. */
function viewsOf(value: unknown, id: string): Record<string, unknown>[] {
  if (value === null || typeof value !== "object") return [];
  const own = value as Record<string, unknown>;
  return [
    ...(own.assignmentId === id ? [own] : []),
    ...Object.values(own).flatMap((child) => viewsOf(child, id)),
  ];
}

const completedEvents = async (userId: string) =>
  (
    await flow.database
      .selectFrom("outbox_events")
      .select("payload")
      .where("event_type", "=", "coding_challenge.phase_completed")
      .execute()
  )
    .map((row) => row.payload as { userId: string; phaseKey: string })
    .filter((payload) => payload.userId === userId)
    .map((payload) => payload.phaseKey);

await test("a wrong challenge file is refused saying where, a good one stays a draft until staff publish it, and a learner can do neither", async () => {
  const { client } = await newLearner();

  const unreadable = await importFile({ ...definition(), title: undefined });
  assert.equal(unreadable.saved, false);
  assert.deepEqual(unreadable.report.errors, [
    { path: "/title", message: "This is missing." },
  ]);
  const file = definition();
  file.items[1]!.patternKey = "zz";
  const mistaken = await importFile(file);
  assert.equal(mistaken.saved, false);
  assert.ok(
    mistaken.report.errors.some(
      (error) =>
        error.path === "/items/1/patternKey" && /"zz"/.test(error.message),
    ),
    JSON.stringify(mistaken.report.errors),
  );
  assert.equal((await storedFile()).definition, null, "nothing was saved");

  const saved = await importFile(definition());
  assert.equal(saved.saved, true, JSON.stringify(saved.report));
  assert.equal((await storedFile()).status, "draft");
  refused(await flow.visitor().get(`/v1/challenges/${SLUG}`), 404);
  refused(await client.get(`/v1/challenges/${SLUG}/me`), 404);

  refused(await client.put(staffPath, { definition: definition() }), 403);
  refused(await client.post(`${staffPath}/publish`), 403);
  assert.equal((await storedFile()).status, "draft");

  assert.equal(
    ok(await admin.post<ImportChallengeResponse>(`${staffPath}/publish`)).saved,
    true,
  );
  ok(await flow.visitor().get(`/v1/challenges/${SLUG}`));
  assert.equal((await home(client)).status, "not_started");
});

await test("the second problem cannot be opened, submitted or have its solution read until the first one passes", async () => {
  const { client } = await newLearner();
  // Staff pass every door, so they can read what a submit of B looks like.
  const { exercise } = ok(await openLab(admin, B));

  for (const response of [
    await openLab(client, B),
    await send(client, B, exercise, RIGHT),
    await client.post(`${labUrl(B)}/solution`),
  ]) {
    refused(response, 409, "CHALLENGE_ITEM_LOCKED");
    assert.equal(
      (details(response).waitingFor as { assignmentId: string }).assignmentId,
      A,
    );
  }

  await solve(client, A);
  refused(await openLab(client, B), 409, "CHALLENGE_PICK_REQUIRED");
  ok(await pick(client, "bb"));
  await solve(client, B);
});

await test("a hidden pattern is not told before the learner passes, and the pick needs a real reason and cannot be changed", async () => {
  const { client } = await newLearner();
  await solve(client, A);

  const locked = await openLab(client, B);
  refused(locked, 409, "CHALLENGE_PICK_REQUIRED");
  const { options, ...rest } = details(locked);
  assert.deepEqual(options, [
    { key: "aa", name: "Two Pointers" },
    { key: "bb", name: SECRET },
    { key: "cc", name: "Hash Map" },
  ]);
  assert.ok(!JSON.stringify(rest).includes(SECRET));

  /** The home, lab header, both lab lists and the patterns page. */
  async function assertPatternKept(
    ownPick: { key: string; name: string } | null,
  ) {
    const me = await home(client);
    const mine = viewsOf(me, B);
    assert.ok(mine.length > 0, "the home lists the hidden problem");
    for (const view of mine) assert.equal(view.pattern ?? null, null);

    const top = await header(client, B);
    assert.equal(top.item.pattern, null);
    assert.equal(top.revealedPattern, null);
    // Their own words back, and not whether they were right.
    const { pick: locked, ...others } = top;
    assert.deepEqual(locked, ownPick);
    assert.equal(top.pickWasRight, null);
    assert.ok(!JSON.stringify(others).includes(SECRET));

    for (const url of [
      `/v1/courses/${course.id}/practice`,
      `/v1/courses/${course.id}/lessons/${day2}/practice`,
    ]) {
      const list = ok(await client.get(url));
      assert.equal(viewsOf(list, B).length, 1);
      assert.ok(!JSON.stringify(list).includes(SECRET), url);
    }

    const { patterns } = ok(
      await client.get<ChallengePatternsResponse>(
        `/v1/challenges/${SLUG}/patterns/me`,
      ),
    );
    assert.equal(viewsOf(patterns, B).length, 0);
  }
  await assertPatternKept(null);

  refused(await pick(client, "bb", "Too short."), 400);
  refused(await openLab(client, B), 409, "CHALLENGE_PICK_REQUIRED");
  assert.equal(
    ok((await pick(client, "bb")) as FlowResponse<{ correct: null }>).correct,
    null,
    "a pick does not say whether it was right",
  );
  refused(await pick(client, "aa"), 409, "CHALLENGE_PICK_LOCKED");

  assert.deepEqual(ok(await openLab(client, B)).exercise.topics, []);
  await assertPatternKept({ key: "bb", name: SECRET });

  await solve(client, B);
  const after = await header(client, B);
  assert.deepEqual(after.revealedPattern, {
    key: "bb",
    name: SECRET,
    whenToUse: "w",
  });
  assert.equal(after.pickWasRight, true);
  assert.equal((await home(client)).patterns.found, 1);
  assert.deepEqual(ok(await openLab(client, B)).exercise.topics, [SECRET]);
});

await test("a wrong pick is told back as picked, with no word of the right one", async () => {
  const { client } = await newLearner();
  await solve(client, A);
  ok(await pick(client, "aa"));
  const top = await header(client, B);
  assert.deepEqual(top.pick, { key: "aa", name: "Two Pointers" });
  assert.equal(top.pickWasRight, null);
  assert.ok(!JSON.stringify(top).includes(SECRET));
});

/** Claimed a pass on wrong code for B; only its right pass on A counts. */
let cheater = "";

await test("an answer the browser calls passed but our server fails opens nothing and finds no pattern", async () => {
  const learner = await newLearner();
  const { client } = learner;
  cheater = learner.userId;

  const lie = await solve(client, A, WRONG);
  assert.equal(lie.rerun, true);
  assert.equal(lie.passed, false);
  refused(await openLab(client, B), 409, "CHALLENGE_ITEM_LOCKED");

  await solve(client, A);
  ok(await pick(client, "bb"));
  assert.equal((await solve(client, B, WRONG)).passed, false);
  const me = await home(client);
  assert.equal(me.patterns.found, 0);
  assert.equal(me.dayPlan.find((day) => day.day === 2)!.done, false);
  assert.equal((await header(client, B)).revealedPattern, null);
});

/** Finished phase one with a right pick and started phase two. */
let finisher: { client: FlowClient; userId: string };

await test("the next phase opens only once the first is complete and enough patterns are found, and finishing is announced once", async () => {
  const guesser = await newLearner();
  await solve(guesser.client, A);
  ok(await pick(guesser.client, "cc"));
  await solve(guesser.client, B);
  assert.equal((await home(guesser.client)).patterns.found, 0);
  const short = await startPhaseTwo(guesser.client);
  refused(short, 409, "CHALLENGE_PHASE_LOCKED");
  assert.deepEqual(details(short).missing, ["patterns"]);
  refused(await openLab(guesser.client, C), 409, "CHALLENGE_PHASE_LOCKED");

  finisher = await newLearner();
  const { client, userId } = finisher;
  await solve(client, A);
  const early = await startPhaseTwo(client);
  refused(early, 409, "CHALLENGE_PHASE_LOCKED");
  assert.deepEqual(details(early).missing, ["complete", "patterns"]);
  assert.deepEqual(await completedEvents(userId), []);

  ok(await pick(client, "bb"));
  await solve(client, B);
  assert.equal((await home(client)).nextPhase!.canStart, true);
  refused(await openLab(client, C), 409, "CHALLENGE_PHASE_LOCKED");
  ok(await startPhaseTwo(client));
  ok(await openLab(client, C));

  await solve(client, B);
  ok(await startPhaseTwo(client));
  assert.deepEqual(await completedEvents(userId), ["p1"]);
});

await test("after staff import a changed file learners keep their solves, finds and phase, and a started phase cannot be renamed", async () => {
  const progress = async () => {
    const me = await home(finisher.client);
    return {
      found: me.patterns.found,
      phases: me.phases.map(({ key, startedOn, completedAt }) => ({
        key,
        startedOn,
        completedAt,
      })),
      done: me.dayPlan.map((day) => day.done),
    };
  };
  const before = await progress();
  assert.equal(before.found, 1);
  assert.deepEqual(before.done, [true, true, false]);

  const changed = definition("Flow challenge, second edition");
  changed.phases[1]!.title = "Phase two, renamed title";
  assert.equal((await importFile(changed)).saved, true);
  assert.equal(
    (await home(finisher.client)).title,
    "Flow challenge, second edition",
  );
  assert.deepEqual(await progress(), before);
  ok(await openLab(finisher.client, C));

  const renamed = await importFile(definition("Third", "other"));
  assert.equal(renamed.saved, false);
  assert.deepEqual(
    renamed.report.errors.map((error) => error.path),
    ["/phases"],
  );
  assert.match(renamed.report.errors[0]!.message, /"p2"/);
  assert.equal(
    (await storedFile()).definition!.title,
    "Flow challenge, second edition",
  );
  assert.deepEqual(await progress(), before);
});

await test("the ranking reads one first pass per learner and problem, page by page without repeats", async () => {
  const source = createCodingRewardSource({ database: flow.database });
  const rows: Awaited<ReturnType<typeof source.listFirstPasses>> = [];
  let cursor: { updatedAt: string; submissionId: string } | undefined;
  // A cursor that did not move on would loop for ever; 50 pages is plenty.
  for (let page = 0; page < 50; page += 1) {
    const next = await source.listFirstPasses({
      since: new Date(0),
      limit: 2,
      cursor,
    });
    if (next.length === 0) break;
    rows.push(...next);
    const { updatedAt, submissionId } = next.at(-1)!;
    cursor = { updatedAt, submissionId };
  }

  const keys = rows.map((row) => `${row.userId} ${row.assignmentId}`);
  assert.equal(new Set(keys).size, keys.length, "no row comes twice");
  const of = (userId: string) =>
    rows
      .filter((row) => row.userId === userId)
      .map((row) => row.assignmentId)
      .sort();
  // The finisher submitted B twice.
  assert.deepEqual(of(finisher.userId), [A, B].sort());
  assert.deepEqual(of(cheater), [A], "a failed answer is no pass");
  for (const row of rows)
    assert.equal(new Date(row.receivedAt).toISOString(), row.receivedAt);
});

await test("part 2 opens with the learner's own passed answer to part 1", async () => {
  const fast = await createLab(flow, admin, course, day1, "Add, but fast");
  const file = definition();
  file.items.push({
    day: 1,
    position: 2,
    assignmentId: fast.assignmentId,
    patternKey: "aa",
    type: "core",
    partOneAssignmentId: A,
  });
  await importFile(file);
  const { client } = await newLearner();
  await solve(client, A);
  const files = [{ path: "index.js", content: RIGHT }];
  const { draft } = ok(await openLab(client, fast.assignmentId));
  assert.deepEqual(draft?.files, files);
  assert.ok(
    Date.parse(draft!.updatedAt) < Date.parse("2000-01-01"),
    "older than anything typed there",
  );
});

/** Counts the numbers whose opposite is in the list: once, or by every pair. */
const FAST = `exports.pairs = (list) => {
  const seen = new Set(); let found = 0;
  for (const n of list) { if (seen.has(-n)) found += 1; seen.add(n); }
  return found;
};`;
const SLOW = `exports.pairs = (list) => {
  let found = 0;
  for (let i = 0; i < list.length; i++)
    for (let j = 0; j < i; j++) if (list[i] === -list[j]) found += 1;
  return found;
};`;

await test('a "make it fast" lab publishes, fails a slow answer and passes a fast one', async () => {
  const made = await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/coding-exercises`,
    { lessonId: day3, title: "Count the pairs", kind: "function" },
  );
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const exerciseUrl = `/v1/coding-exercises/${made.body.data!.id}`;
  const testCase = { compare: "deepEqual" };
  const written = ok(
    await admin.patch<{ editable: { suiteHash: string } }>(exerciseUrl, {
      statement: "Count the numbers whose opposite is in the list.",
      starterFiles: [
        { path: "index.js", content: "" },
        {
          path: "gen.js",
          content:
            "exports.make = (seed, size) => [Array.from({ length: size }, (_, i) => (i % 2 ? 1 - i : i))];",
          hidden: true,
        },
      ],
      solutionFiles: [{ path: "index.js", content: FAST }],
      slowSolutionFiles: [{ path: "index.js", content: SLOW }],
      entry: { file: "index.js", name: "pairs" },
      tests: {
        format: "cases",
        cases: [
          {
            ...testCase,
            id: "small",
            name: "a few",
            args: [[1, -1, 2]],
            expected: 1,
            hidden: false,
          },
          {
            ...testCase,
            id: "big",
            name: "many numbers",
            args: [],
            expected: null,
            hidden: true,
            generate: {
              file: "gen.js",
              name: "make",
              seed: 1,
              size: 100_000,
            },
          },
        ],
      },
    }),
  );
  const published = ok(
    await admin.post<{ assignments: { id: string }[] }>(
      `${exerciseUrl}/publish`,
      {
        suiteHash: written.editable.suiteHash,
        solutionPassed: true,
        starterFailed: true,
      },
    ),
  );
  const lab = published.assignments[0]!.id;
  const { client } = await newLearner();

  const slow = await solve(client, lab, SLOW);
  assert.equal(slow.rerun, true);
  assert.equal(slow.passed, false);
  assert.equal(slow.passedCount, 1, "right on the small test, too slow on big");
  assert.equal((await solve(client, lab, FAST)).passed, true);
});

setCodeCheckRunnerForTests(null);
await flow.close();
