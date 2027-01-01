import assert from "node:assert/strict";
import { test } from "node:test";
import type { Database } from "@veolms/database";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type QueryResult,
  type Transaction,
} from "kysely";
import type { DomainEvent } from "../../../events/domain-event.types.ts";
import { createNotificationIntents } from "../../notifications/notifications.handlers.ts";
import {
  createChallengeSolves,
  decideSolve,
} from "./challenge-solves.service.ts";
import { sampleDefinition } from "./challenge.sample.ts";

type Row = Record<string, unknown>;

const def = sampleDefinition();
const USER = "90000000-0000-4000-8000-000000000001";
const CHALLENGE = "90000000-0000-4000-8000-000000000002";
const at = (iso: string) => new Date(iso);
const ENROLLED = at("2027-01-04T04:00:00Z");
const PASSED = at("2027-01-04T06:00:00Z");

/* ------------------------------------------------------------- decideSolve */

const facts = (
  over: Partial<Parameters<typeof decideSolve>[0]> = {},
): Parameters<typeof decideSolve>[0] => ({
  submission: {
    status: "checked",
    passed: true,
    serverRerun: true,
    receivedAt: PASSED,
  },
  enrolledAt: ENROLLED,
  labGraded: true,
  item: { difficulty: "medium", type: "core" },
  optimised: false,
  partOne: null,
  mock: null,
  solutionViewedAt: null,
  pick: null,
  ...over,
});
const submission = (over: object) => ({
  submission: { ...facts().submission, ...over },
});
const rightPick = { correct: true, lockedAt: ENROLLED, foundAt: null };

void test("a server pass is noted with its facts", () => {
  assert.deepEqual(decideSolve(facts()), {
    solve: {
      difficulty: "medium",
      problem_type: "core",
      optimised: false,
      zero_reason: null,
      earned_at: PASSED,
    },
    find: false,
  });
});

void test("an attempt not passed or not checked gives nothing", () => {
  for (const over of [{ passed: false }, { status: "checking" }])
    assert.deepEqual(
      decideSolve(facts({ ...submission(over), pick: rightPick })),
      { solve: null, find: false },
    );
});

void test("the browser's word writes nothing for a lab our server grades", () => {
  assert.deepEqual(
    decideSolve(
      facts({ ...submission({ serverRerun: false }), pick: rightPick }),
    ),
    { solve: null, find: false },
  );
});

void test("a pass on a lab our server never grades says so", () => {
  const { solve, find } = decideSolve(
    facts({
      ...submission({ serverRerun: false }),
      labGraded: false,
      pick: rightPick,
    }),
  );
  assert.equal(solve?.zero_reason, "not_server_graded");
  assert.equal(find, false);
});

void test("a server pass counts even if the lab lost its grading since", () => {
  assert.equal(
    decideSolve(facts({ labGraded: false })).solve?.zero_reason,
    null,
  );
});

void test("only a solution opened before the pass is noted", () => {
  const before = decideSolve(
    facts({ solutionViewedAt: at("2027-01-04T05:59:59Z") }),
  );
  assert.equal(before.solve?.zero_reason, "solution_opened");
  // Opened while our checker still had the pass.
  const after = decideSolve(
    facts({ solutionViewedAt: at("2027-01-04T06:00:01Z") }),
  );
  assert.equal(after.solve?.zero_reason, null);
});

void test("a pass received before the start gives nothing", () => {
  assert.deepEqual(
    decideSolve(facts({ enrolledAt: at("2027-01-04T06:00:01Z") })),
    { solve: null, find: false },
  );
});

void test("a Part 2 stores its Part 1's facts", () => {
  const { solve } = decideSolve(
    facts({
      item: { difficulty: "easy", type: "interview" },
      optimised: true,
      partOne: { difficulty: "hard", type: "real_world" },
    }),
  );
  assert.equal(solve?.difficulty, "hard");
  assert.equal(solve?.problem_type, "real_world");
  assert.equal(solve?.optimised, true);
});

void test("a Part 2 whose Part 1 left the challenge uses its own", () => {
  const { solve } = decideSolve(facts({ optimised: true }));
  assert.equal(solve?.difficulty, "medium");
  assert.equal(solve?.optimised, true);
});

void test("a mock pass is judged by when it was received", () => {
  const inTime = decideSolve(facts({ mock: { endsAt: PASSED } }));
  assert.equal(inTime.solve?.zero_reason, null);
  const late = decideSolve(
    facts({ mock: { endsAt: at("2027-01-04T05:59:59Z") }, pick: rightPick }),
  );
  assert.equal(late.solve?.zero_reason, "over_time");
  assert.equal(late.find, true);
});

void test("a mock day with no clock is not noted, so it is not fixed at 0", () => {
  assert.deepEqual(
    decideSolve(facts({ mock: { endsAt: null }, pick: rightPick })),
    { solve: null, find: true },
  );
});

void test("one reason: not graded, then solution, then time", () => {
  const all = {
    solutionViewedAt: ENROLLED,
    mock: { endsAt: ENROLLED },
  };
  assert.equal(decideSolve(facts(all)).solve?.zero_reason, "solution_opened");
  assert.equal(
    decideSolve(
      facts({
        ...all,
        ...submission({ serverRerun: false }),
        labGraded: false,
      }),
    ).solve?.zero_reason,
    "not_server_graded",
  );
});

void test("a find needs a right pick made before, not yet found", () => {
  assert.equal(decideSolve(facts({ pick: rightPick })).find, true);
  // Opening the solution is noted on the solve; the find still stands.
  assert.equal(
    decideSolve(facts({ pick: rightPick, solutionViewedAt: ENROLLED })).find,
    true,
  );
  for (const pick of [
    { ...rightPick, correct: false },
    { ...rightPick, foundAt: ENROLLED },
    { ...rightPick, lockedAt: at("2027-01-04T06:00:01Z") },
  ])
    assert.equal(decideSolve(facts({ pick })).find, false);
});

/* -------------------------------------------------- onPass, completeIfDone */

const items = [
  ...def.items.map((item) => ({
    assignment_id: item.assignmentId,
    phase_key: def.phases.find(
      (p) => item.day >= p.fromDay && item.day <= p.toDay,
    )!.key,
    is_check: false,
    day: item.day,
    position: item.position,
    problem_type: item.type,
    part_one_assignment_id: item.partOneAssignmentId ?? null,
  })),
  ...def.patternChecks.map((check) => ({
    assignment_id: check.assignmentId,
    phase_key: check.phaseKey,
    is_check: true,
    day: null,
    position: check.position,
    problem_type: check.type,
    part_one_assignment_id: null,
  })),
].map((item) => ({
  ...item,
  challenge_id: CHALLENGE,
  kind: "function",
  has_tests: true,
  difficulty: "medium",
  version_id: "version",
  deleted: false,
  lesson_published: true,
}));
const id = (index: number) => items[index]!.assignment_id;
/** Phase "first": items 0-8 are on days 1-3, the last three are checks. */
const firstPhase = items.filter((i) => i.phase_key === "first" && !i.is_check);
const checks = items.filter((i) => i.is_check);

function setup() {
  const state = {
    status: "published",
    definition: def,
    labs: items.map((item) => ({ ...item })),
    enrolments: [
      { phase_key: "first", started_on: "2027-01-04", created_at: ENROLLED },
    ] as Row[],
    submissions: new Map<string, Row>(),
    passes: new Map<string, Row>(),
    picks: [] as Row[],
    mocks: [] as Row[],
    solves: [] as Row[],
    completions: [] as Row[],
  };
  const events: DomainEvent[] = [];

  function answer({ sql, parameters }: CompiledQuery): Row[] {
    const insertedRow = () => {
      const columns = sql.slice(sql.indexOf("(") + 1, sql.indexOf(")"));
      return Object.fromEntries(
        columns
          .split(", ")
          .map((column, i) => [column.replaceAll('"', ""), parameters[i]]),
      ) as Row;
    };
    const insertOnce = (table: Row[], keys: string[]) => {
      const row = insertedRow();
      if (table.some((other) => keys.every((key) => other[key] === row[key])))
        return [];
      table.push(row);
      return [row];
    };
    if (sql.startsWith('insert into "coding_challenge_solves"'))
      return insertOnce(state.solves, ["user_id", "assignment_id"]);
    if (sql.startsWith('insert into "coding_challenge_completions"'))
      return insertOnce(state.completions, ["user_id", "phase_key"]);
    if (sql.startsWith('update "coding_challenge_picks"')) {
      const [found_at, , assignmentId] = parameters;
      for (const pick of state.picks)
        if (pick.assignment_id === assignmentId && !pick.found_at)
          pick.found_at = found_at;
      return [];
    }
    if (sql.includes('from "coding_submissions"')) {
      const row = state.submissions.get(parameters[0] as string);
      return row ? [row] : [];
    }
    if (sql.includes('inner join "coding_challenges" as "c"')) {
      const item = state.labs.find((i) => i.assignment_id === parameters[0]);
      return item
        ? [
            {
              ...item,
              id: CHALLENGE,
              status: state.status,
              definition: state.definition,
            },
          ]
        : [];
    }
    if (sql.includes('from "coding_challenge_enrolments"'))
      return state.enrolments.filter(
        (row) => parameters[2] === undefined || row.phase_key === parameters[2],
      );
    if (sql.includes('inner join "coding_assignments" as "a"'))
      return state.labs;
    if (sql.includes("left join coding_learner_states"))
      return state.labs.map((item) => ({
        assignmentId: item.assignment_id,
        firstPassedAt: null,
        solutionViewedAt: null,
        pendingPass: false,
        serverPassed: false,
        lastPassedAt: null,
        ...state.passes.get(item.assignment_id),
      }));
    if (sql.includes('from "coding_challenge_picks"')) return state.picks;
    if (sql.includes('from "coding_challenge_mock_starts"')) return state.mocks;
    if (sql.includes('from "coding_quick_checks"')) return [];
    throw new Error(`Unexpected query: ${sql}`);
  }

  const database = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
      createDriver: () =>
        Object.assign(new DummyDriver(), {
          acquireConnection: async () => ({
            executeQuery: async <R>(query: CompiledQuery) =>
              ({ rows: answer(query) as R[] }) satisfies QueryResult<R>,
            streamQuery: () => {
              throw new Error("Not used.");
            },
          }),
        }),
    },
  });
  const trx = database as unknown as Transaction<Database>;
  const service = createChallengeSolves({
    outbox: {
      publish: async (_trx, event) => {
        events.push(event);
        return true;
      },
    },
  });

  let count = 0;
  /** What settle() leaves behind for a passing attempt, then its call. */
  function store(assignmentId: string, over: Row = {}) {
    const submissionId = `sub-${(count += 1)}`;
    const row = {
      user_id: USER,
      assignment_id: assignmentId,
      status: "checked",
      passed: true,
      server_rerun: true,
      received_at: PASSED,
      ...over,
    };
    state.submissions.set(submissionId, row);
    const old = state.passes.get(assignmentId);
    state.passes.set(assignmentId, {
      ...old,
      firstPassedAt: PASSED,
      serverPassed: old?.serverPassed === true || row.server_rerun,
    });
    return submissionId;
  }
  const pass = async (assignmentId: string, over: Row = {}) => {
    const submissionId = store(assignmentId, over);
    await service.onPass(trx, { submissionId });
    return submissionId;
  };
  return { state, events, service, trx, store, pass };
}

void test("a server pass writes one row, and a later one changes nothing", async () => {
  const { state, pass } = setup();
  const first = await pass(id(3));
  await pass(id(3), { received_at: at("2027-01-05T06:00:00Z") });
  assert.equal(state.solves.length, 1);
  assert.equal(state.solves[0]!.submission_id, first);
  assert.equal(state.solves[0]!.challenge_id, CHALLENGE);
  assert.equal(state.solves[0]!.zero_reason, null);
});

void test("two verdicts settling at once write one row", async () => {
  const { state, service, trx, store } = setup();
  const both = [store(id(3)), store(id(3))];
  await Promise.all(
    both.map((submissionId) => service.onPass(trx, { submissionId })),
  );
  assert.equal(state.solves.length, 1);
});

void test("a browser-only pass writes nothing", async () => {
  const { state, events, pass } = setup();
  await pass(id(3), { server_rerun: false });
  assert.deepEqual([state.solves, state.completions, events], [[], [], []]);
});

void test("a web lab gets a row that says our server never graded it", async () => {
  const { state, pass } = setup();
  state.labs[3]!.kind = "web";
  await pass(id(3), { server_rerun: false });
  assert.equal(state.solves[0]!.zero_reason, "not_server_graded");
});

void test("no enrolment, or a pass from before it: nothing", async () => {
  const { state, pass } = setup();
  await pass(id(3), { received_at: at("2027-01-04T03:00:00Z") });
  state.enrolments = [];
  await pass(id(4));
  assert.deepEqual(state.solves, []);
});

void test("a draft challenge and a lab in no challenge: nothing", async () => {
  const { state, pass } = setup();
  await pass("another-lab");
  state.status = "draft";
  await pass(id(3));
  assert.deepEqual(state.solves, []);
});

void test("a re-import that changed difficulty changes nothing noted", async () => {
  const { state, pass } = setup();
  await pass(id(3));
  state.labs[3]!.difficulty = "hard";
  await pass(id(3));
  assert.equal(state.solves.length, 1);
  assert.equal(state.solves[0]!.difficulty, "medium");
});

void test("a Part 2 is read from its Part 1", async () => {
  const { state, pass } = setup();
  state.labs[0]!.difficulty = "hard";
  await pass(id(1));
  assert.equal(state.solves[0]!.difficulty, "hard");
  assert.equal(state.solves[0]!.problem_type, "core");
  assert.equal(state.solves[0]!.optimised, true);
});

void test("the solution opened first is read from the learner's state", async () => {
  const { state, pass } = setup();
  state.passes.set(id(3), { solutionViewedAt: ENROLLED });
  await pass(id(3));
  assert.equal(state.solves[0]!.zero_reason, "solution_opened");
});

void test("a mock pass after time is noted as over time and still a find", async () => {
  const { state, pass } = setup();
  state.mocks = [{ day: 3, started_at: ENROLLED, ends_at: ENROLLED }];
  state.picks = [
    {
      assignment_id: id(6),
      correct: true,
      locked_at: ENROLLED,
      found_at: null,
    },
  ];
  await pass(id(6));
  assert.equal(state.solves[0]!.zero_reason, "over_time");
  assert.equal(state.picks[0]!.found_at, PASSED);
});

void test("the last item writes one completion and one event", async () => {
  const { state, events, pass } = setup();
  for (const item of checks) await pass(item.assignment_id);
  for (const item of firstPhase.slice(0, -1)) await pass(item.assignment_id);
  assert.equal(state.completions.length, 0);
  // The checks were passed first and finished nothing: they never count.
  await pass(firstPhase.at(-1)!.assignment_id);
  await pass(firstPhase.at(-1)!.assignment_id);
  await pass(checks[0]!.assignment_id);
  assert.equal(state.completions.length, 1);
  assert.equal(state.completions[0]!.phase_key, "first");
  assert.equal(events.length, 1);
  assert.equal(events[0]!.type, "coding_challenge.phase_completed");
  assert.equal(events[0]!.version, 1);
  assert.equal(
    events[0]!.dedupeKey,
    `coding_challenge.phase_completed:${USER}:${CHALLENGE}:first`,
  );
  // The worker must know the event, and it notifies nobody.
  assert.deepEqual(
    await createNotificationIntents(events[0]!.type, events[0]!.payload, {
      listActiveCourseRecipientUserIds: async () => [],
    }),
    [],
  );
});

void test("a phase passed before the start is completed by the start", async () => {
  const { state, events, service, trx, store } = setup();
  for (const item of firstPhase) store(item.assignment_id);
  await service.completeIfDone(trx, USER, CHALLENGE, "first");
  await service.completeIfDone(trx, USER, CHALLENGE, "first");
  assert.equal(state.completions.length, 1);
  assert.equal(events.length, 1);
});

void test("a late verdict on a pass from before the start still completes", async () => {
  const { state, pass, store } = setup();
  for (const item of firstPhase.slice(0, -1)) store(item.assignment_id);
  await pass(firstPhase.at(-1)!.assignment_id, {
    received_at: at("2027-01-04T03:00:00Z"),
  });
  assert.deepEqual(state.solves, []);
  assert.equal(state.completions.length, 1);
});

void test("a phase not started, or one with no items, is never completed", async () => {
  const { state, service, trx, store } = setup();
  for (const item of items) store(item.assignment_id);
  await service.completeIfDone(trx, USER, CHALLENGE, "second");
  state.enrolments.push({ phase_key: "ghost", created_at: ENROLLED });
  await service.completeIfDone(trx, USER, CHALLENGE, "ghost");
  assert.deepEqual(state.completions, []);
});

void test("a phase is finished without the labs nobody can open", async () => {
  const { state, pass } = setup();
  const hidden = firstPhase.at(-1)!.assignment_id;
  state.labs.find((lab) => lab.assignment_id === hidden)!.lesson_published =
    false;
  for (const item of firstPhase.slice(0, -1)) await pass(item.assignment_id);
  assert.equal(state.completions.length, 1);
});

void test("a phase with nothing to open is never completed", async () => {
  const { state, service, trx, store } = setup();
  for (const item of firstPhase) store(item.assignment_id);
  for (const lab of state.labs) lab.lesson_published = false;
  await service.completeIfDone(trx, USER, CHALLENGE, "first");
  assert.deepEqual(state.completions, []);
});

void test("a Part 2 is never a find, whatever pick is left over on it", async () => {
  const { state, pass } = setup();
  state.picks = [
    {
      assignment_id: id(1),
      correct: true,
      locked_at: ENROLLED,
      found_at: null,
    },
  ];
  await pass(id(1));
  assert.equal(state.picks[0]!.found_at, null);
});
