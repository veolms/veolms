import assert from "node:assert/strict";
import { test } from "node:test";
import { generateSealingKeyPair, sealAttempt } from "@veolms/code-checker/seal";
import {
  CHALLENGE_ERROR_CODES as CODES,
  challengeEnrolmentSchema,
  challengeItemLockedDetailsSchema,
  challengeMockStartDetailsSchema,
  challengeMockStartSchema,
  challengePhaseLockedDetailsSchema,
  challengePickRequiredDetailsSchema,
  challengePrerequisiteDetailsSchema,
  codingLessonSchema,
  editorLabFilesSchema,
  patternPickResponseSchema,
  type ChallengeDefinition,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type QueryResult,
} from "kysely";
import type { AppError } from "../../../lib/errors.ts";
import { createLearnerService } from "../learner/learner.service.ts";
import { createChallengeGates } from "./challenge-gates.service.ts";
import { defaultPickOptions } from "./challenge.check.ts";
import {
  beforeLab,
  beforeLesson,
  sampleDefinition,
  sampleFacts,
  samplePrerequisite,
} from "./challenge.sample.ts";

const sample = sampleDefinition();
const facts = sampleFacts(sample);
const COURSE = facts.courseId;
const WARM_UP = "60000000-0000-4000-8000-000000000001";
const CHALLENGE = "70000000-0000-4000-8000-000000000001";
const staff = { id: "staff", roles: ["instructor"] };
const learner = { id: "learner", roles: ["student"] };

// Day 1: a Part 1, its Part 2, one more. Days 2 and 3 (mock) hide patterns.
// Days 4 and 5 are the second phase.
const [P1, P2, TWINS, D2_TALLY, D2_TWINS, D2_FRAME, M_TALLY, M_TWINS, M_FRAME] =
  sample.items.map((item) => item.assignmentId) as string[];
const [LADDER, FINAL_A] = sample.items.slice(9).map((i) => i.assignmentId);
const [CHECK] = sample.patternChecks.map((check) => check.assignmentId);
const FIRST_PHASE = sample.items.slice(0, 9).map((item) => item.assignmentId);

const versionOf = (id: string) => `4${id.slice(1)}`;
const exerciseOf = (id: string) => `5${id.slice(1)}`;

const starterFiles = [
  { path: "index.js", content: "// start" },
  { path: "lib.js", content: "// read only", readOnly: true },
  { path: "data.js", content: "// hidden", hidden: true },
];

type Row = Record<string, unknown>;

/** The challenge's item rows, as an import of `def` writes them. */
function itemRows(def: ChallengeDefinition): Row[] {
  const shared = { challenge_id: CHALLENGE, part_key: null, stage: null };
  return [
    ...def.items.map((item) => ({
      ...shared,
      assignment_id: item.assignmentId,
      phase_key: def.phases.find(
        (phase) => item.day >= phase.fromDay && item.day <= phase.toDay,
      )!.key,
      is_check: false,
      day: item.day,
      position: item.position,
      pattern_key: item.patternKey,
      problem_type: item.type,
      hide_pattern: item.hidePattern,
      pick_options: item.hidePattern ? defaultPickOptions(def, item) : [],
      part_one_assignment_id: item.partOneAssignmentId ?? null,
    })),
    ...def.patternChecks.map((check) => ({
      ...shared,
      assignment_id: check.assignmentId,
      phase_key: check.phaseKey,
      is_check: true,
      day: null,
      position: check.position,
      pattern_key: check.patternKey,
      problem_type: check.type,
      hide_pattern: true,
      pick_options: defaultPickOptions(def, check),
      part_one_assignment_id: null,
    })),
  ];
}

/**
 * The course and the challenge tables in memory, behind the real repository
 * queries. Every query is kept so a test can see what was asked and written.
 */
function setup(overrides: Partial<ChallengeDefinition> = {}) {
  const definition = sampleDefinition(overrides);
  const state = {
    status: "published",
    definition,
    items: itemRows(definition),
    lessons: [...facts.lessons.keys()].map((id, i) => ({
      id,
      title: `Lesson ${i + 1}`,
      section_id: "section",
      position: i,
      is_published: true,
      is_preview: false,
    })),
    scope: { sectionIds: null } as { sectionIds: string[] | null } | null,
    unpublishedLabs: new Set<string>(),
    deletedLabs: new Set<string>(),
    /** Left out of the items read: an import landed between the two reads. */
    vanished: "",
    learner: new Map<string, Row>(),
    enrolments: [] as Row[],
    picks: [] as Row[],
    mocks: [] as Row[],
    completions: [] as Row[],
    solves: [] as Row[],
    events: [] as Row[],
    kind: "function",
    drafts: [] as Row[],
    submissions: [] as Row[],
    warmUp: { passed: 0, total: 0 },
    checks: [] as Row[],
    solutionPolicy: "after_pass",
  };
  const queries: CompiledQuery[] = [];
  let now = new Date("2026-12-24T20:00:00Z"); // 25 December in Kolkata

  const lessonOf = (assignmentId: string) =>
    facts.assignments.get(assignmentId)?.lessonId ?? null;
  const assignmentRow = (id: string) => ({
    id,
    // The other placement holds the same exercise as a hidden item.
    exercise_id: exerciseOf(id === OTHER ? D2_TALLY! : id),
    exercise_version_id: state.unpublishedLabs.has(id) ? null : versionOf(id),
    course_id: COURSE,
    lesson_id: lessonOf(id),
    required: true,
    note_only: false,
    solution_policy: state.solutionPolicy,
    solution_after_failed_submits: 3,
    version_number: 1,
  });
  const lab = (id: string) => ({
    ...assignmentRow(id),
    version_id: assignmentRow(id).exercise_version_id,
    title: facts.assignments.get(id)?.title ?? "Another lab",
    kind: state.kind,
    difficulty: "easy",
    estimated_minutes: 10,
    topics: ["secret-topic"],
    entry: { file: "index.js", name: "solve" },
    deleted: state.deletedLabs.has(id),
    lesson_published: state.lessons.some(
      (lesson) => lesson.id === lessonOf(id) && lesson.is_published,
    ),
    has_tests: true,
  });
  const key = (user: unknown, assignment: unknown) => `${user}:${assignment}`;
  const mine = (rows: Row[], user: unknown) =>
    rows.filter((row) => row.user_id === user);

  function inserted(sql: string, parameters: readonly unknown[]): Row {
    const columns = /\(([^)]*)\) values/
      .exec(sql)![1]!
      .split(", ")
      .map((column) => column.replaceAll('"', ""));
    return Object.fromEntries(columns.map((c, i) => [c, parameters[i]]));
  }

  /** `insert ... on conflict do nothing`. */
  function addOnce(table: Row[], row: Row, columns: string[]) {
    if (table.some((old) => columns.every((c) => old[c] === row[c]))) return [];
    table.push(row);
    return [row];
  }

  function answer({ sql, parameters }: CompiledQuery): Row[] {
    const p = parameters as unknown[];
    const starts = (text: string) => sql.startsWith(text);
    const from = (table: string) => sql.includes(`from "${table}"`);

    if (starts('insert into "coding_challenge_enrolments"'))
      return addOnce(state.enrolments, inserted(sql, p), [
        "user_id",
        "challenge_id",
        "phase_key",
      ]);
    if (starts('update "coding_challenge_enrolments"')) {
      const [startedOn, user, , phase] = p;
      for (const row of mine(state.enrolments, user))
        if (row.phase_key === phase) row.started_on = startedOn;
      return [];
    }
    if (starts('delete from "coding_challenge_enrolments"')) {
      const [user, , phase] = p;
      state.enrolments = state.enrolments.filter(
        (row) => row.user_id !== user || row.phase_key !== phase,
      );
      return [];
    }
    if (starts('insert into "coding_challenge_picks"'))
      return addOnce(state.picks, inserted(sql, p), [
        "user_id",
        "assignment_id",
      ]);
    if (starts('insert into "coding_challenge_mock_starts"'))
      return addOnce(state.mocks, inserted(sql, p), ["user_id", "day"]);
    if (starts('insert into "coding_submissions"')) {
      const row = inserted(sql, p);
      state.submissions.push(row);
      return [row];
    }
    if (starts('insert into "coding_drafts"')) {
      state.drafts.push(inserted(sql, p));
      return [];
    }
    if (starts('insert into "coding_learner_states"')) {
      if (!sql.includes('"first_pass_submission_id"'))
        return [{ attempts_count: 0, solution_viewed_at: now }];
      const row = inserted(sql, p);
      if (row.first_passed_at)
        state.learner.set(key(row.user_id, row.assignment_id), {
          firstPassedAt: row.first_passed_at,
        });
      return [row];
    }
    if (starts('update "coding_submissions" set "status"')) {
      const set = sql.slice(0, sql.indexOf(" where "));
      const row = state.submissions.find(
        (old) => old.status === "checking" && p.includes(old.id),
      );
      if (!row) return [];
      for (const [, column, n] of set.matchAll(/"(\w+)" = \$(\d+)/g))
        row[column!] = p[Number(n) - 1];
      return [{ id: row.id }];
    }
    if (starts('insert into "coding_challenge_completions"'))
      return addOnce(state.completions, inserted(sql, p), [
        "user_id",
        "challenge_id",
        "phase_key",
      ]);
    if (starts('insert into "coding_challenge_solves"')) {
      state.solves.push(inserted(sql, p));
      return [];
    }
    if (starts('insert into "outbox_events"')) {
      state.events.push(inserted(sql, p));
      return [];
    }
    if (starts("insert") || starts("update") || starts("delete")) return [];

    if (starts('select "c".*, "i".*')) {
      const item = state.items.find((row) => row.assignment_id === p[0]);
      return item
        ? [
            {
              ...item,
              id: CHALLENGE,
              course_id: COURSE,
              slug: state.definition.slug,
              status: state.status,
              definition: state.definition,
            },
          ]
        : [];
    }
    if (starts('select "i"."assignment_id" from "coding_challenge_items"')) {
      const user = p.find((v) => String(v).startsWith("learner"));
      if (state.status !== "published") return [];
      // As the query is written: Part 1 counts once it is joined.
      const withPartOne = sql.includes('"part_one_assignment_id"');
      const partOne = (row: Row) =>
        withPartOne
          ? state.items.find(
              (old) => old.assignment_id === row.part_one_assignment_id,
            )
          : undefined;
      const solved = (id: unknown) =>
        state.learner.get(key(user, id))?.firstPassedAt;
      return state.items.filter(
        (row) =>
          p.includes(row.assignment_id) &&
          (row.hide_pattern || partOne(row)?.hide_pattern) &&
          !solved(row.assignment_id) &&
          !solved(partOne(row)?.assignment_id),
      );
    }
    if (starts('select "i".*'))
      return state.items
        .filter((item) => item.assignment_id !== state.vanished)
        .map((item) => ({
          ...lab(item.assignment_id as string),
          ...item,
        }));
    if (sql.includes("from coding_challenge_items i")) {
      const user = p[0];
      return state.items.map((item) => ({
        assignmentId: item.assignment_id,
        firstPassedAt: null,
        solutionViewedAt: null,
        pendingPass: false,
        serverPassed: false,
        lastPassedAt: null,
        ...state.learner.get(key(user, item.assignment_id)),
      }));
    }
    if (from("coding_challenges")) {
      const column = sql.includes('"slug" = $1') ? "slug" : "id";
      const row = {
        id: CHALLENGE,
        course_id: COURSE,
        slug: state.definition.slug,
        status: state.status,
        definition: state.definition,
      };
      return p[0] === row[column] ? [row] : [];
    }
    if (from("coding_challenge_enrolments"))
      return mine(state.enrolments, p[0]).filter(
        (row) => p[2] === undefined || row.phase_key === p[2],
      );
    if (from("coding_challenge_picks")) return mine(state.picks, p[0]);
    if (from("coding_challenge_mock_starts"))
      return mine(state.mocks, p[0]).filter(
        (row) => p[2] === undefined || row.day === p[2],
      );
    if (from("coding_challenge_completions"))
      return mine(state.completions, p[0]);
    if (from("coding_challenge_solves")) return mine(state.solves, p[0]);

    if (from("coding_assignments") && p.includes(WARM_UP))
      return Array.from({ length: state.warmUp.total }, (_, i) => ({
        assignment_id: beforeLab(i + 1),
        lesson_id: beforeLesson(1),
        first_passed_at: i < state.warmUp.passed ? now : null,
      }));
    if (from("coding_quick_checks")) return state.checks;
    if (from("coding_exercise_versions"))
      return [
        {
          id: p[0],
          version_number: 1,
          statement: "Count the apples.",
          starter_files: starterFiles,
          solution_files: [{ path: "index.js", content: "// answer" }],
          entry: { file: "index.js", name: "solve" },
          tests: {
            format: "cases",
            cases: [
              { id: "a", name: "one", args: [1], expected: 1, hidden: false },
            ],
          },
          hints: [],
          settings: {},
          editorial: "How it works.",
          suite_hash: "hash",
        },
      ];
    if (starts('select "files" from "coding_submissions"'))
      return mine(state.submissions, p[0])
        .filter(
          (row) =>
            row.assignment_id === p[1] &&
            row.files !== null &&
            (row.status === "checked"
              ? row.passed
              : row.status === "checking" && row.client_passed),
        )
        .reverse()
        .slice(0, 1);
    if (from("coding_submissions")) {
      if (sql.includes('"attempt_id" = '))
        return mine(state.submissions, p[0]).filter(
          (r) => r.attempt_id === p[1],
        );
      if (sql.includes('"id" = '))
        return state.submissions.filter((row) => row.id === p[0]);
      return [];
    }
    if (from("coding_drafts"))
      return mine(state.drafts, p[0]).filter((r) => r.assignment_id === p[1]);
    if (from("coding_exercises"))
      return [
        {
          id: p[0],
          title: "A lab",
          kind: "function",
          difficulty: "easy",
          estimated_minutes: 10,
          topics: ["secret-topic"],
        },
      ];
    if (from("coding_learner_states")) return [];
    if (from("coding_assignments")) {
      if (sql.includes('"e"."topics"'))
        return p.map((id) => ({ id, topics: ["secret-topic"], settings: {} }));
      if (sql.includes('"a"."id" = '))
        return [assignmentRow(p.at(-1) as string)];
      // The practice lists: of the course, or of one lecture.
      return [...state.items.map((i) => i.assignment_id as string), OTHER]
        .filter(
          (id) =>
            !sql.includes('"a"."lesson_id" = ') ||
            p.includes(lessonOf(id) as never),
        )
        .map((id) => ({
          ...lab(id),
          lesson_id: lessonOf(id) ?? state.lessons[0]!.id,
          attempts_count: 0,
          first_passed_at: null,
        }));
    }
    return []; // permission lookups and settings: nothing
  }

  class MemoryDriver extends DummyDriver {
    override async acquireConnection() {
      return {
        executeQuery: async <R>(query: CompiledQuery) => {
          queries.push(query);
          return { rows: answer(query) } as QueryResult<R>;
        },
        streamQuery: () => {
          throw new Error("not used");
        },
      };
    }
  }
  const database = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new MemoryDriver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });

  const courses: Row[] = [
    { id: COURSE, creator_id: staff.id, title: "Run", slug: "run" },
    {
      id: WARM_UP,
      creator_id: staff.id,
      title: "Warm up",
      slug: "warm-up",
      status: "published",
    },
  ];
  const courseService = {
    findCourseById: async (id: string) =>
      courses.find((course) => course.id === id) as never,
    findLessonById: async (_course: string, id: string) =>
      state.lessons.find((lesson) => lesson.id === id) as never,
    getCourseContent: async ({ id }: { id: string }) =>
      ({
        lessons:
          id === WARM_UP
            ? [1, 2, 3].map((n) => ({
                id: beforeLesson(n),
                title: `Warm up ${n}`,
                section_id: "section",
                is_published: true,
                is_preview: false,
              }))
            : state.lessons,
        sections: [{ id: "section", title: "All", position: 1 }],
        pricing: { pricing_type: "paid" },
        accessRule: { access_type: "restricted" },
      }) as never,
  };
  const options = {
    database,
    courseService,
    accessService: {
      isCourseOpenToLearner: async () => true,
      getAccessScope: async () => state.scope,
    } as never,
    activityCredit: {
      timeZone: async () => "Asia/Kolkata",
      loadThresholdPolicy: async () => ({}) as never,
      credit: async () => undefined,
    } as never,
  };
  const gates = createChallengeGates({ ...options, clock: { now: () => now } });

  const pair = generateSealingKeyPair();
  const sealKey = { kid: "test", publicKey: pair.publicKey };
  const service = () =>
    createLearnerService({
      ...options,
      getAcademyId: async () => "academy",
      authService: {} as never,
      learningSignal: { changed() {}, codingChecked() {} },
      runner: () => ({ kind: "trust" }) as never,
      sealing: {
        current: sealKey,
        privateKeys: { test: pair.privateKey },
      } as never,
    });

  const pass = (ids: string[], facts_: Row = {}) => {
    for (const id of ids)
      state.learner.set(key(learner.id, id), {
        firstPassedAt: now,
        serverPassed: true,
        ...facts_,
      });
  };
  return {
    state,
    courses,
    database,
    queries,
    gates,
    service,
    sealKey,
    pass,
    setNow: (value: string) => (now = new Date(value)),
    open: (id: string) => gates.openLab(learner, id, { isManager: false }),
    writes: () =>
      queries.filter((query) => /^(insert|update|delete)/.test(query.sql)),
  };
}

const OTHER = "80000000-0000-4000-8000-000000000001";

const detailSchemas = {
  [CODES.prerequisite]: challengePrerequisiteDetailsSchema,
  [CODES.phaseLocked]: challengePhaseLockedDetailsSchema,
  [CODES.itemLocked]: challengeItemLockedDetailsSchema,
  [CODES.mockStart]: challengeMockStartDetailsSchema,
  [CODES.pickRequired]: challengePickRequiredDetailsSchema,
};

/** The refusal, its details exactly what the contract names. */
async function refused<T = Row>(
  promise: Promise<unknown>,
  code: string,
  status = 409,
): Promise<T> {
  const error = await promise.then(
    () => assert.fail(`Expected ${code}, but it was allowed.`),
    (thrown: AppError) => thrown,
  );
  assert.equal(error.code, code, error.message);
  assert.equal(error.statusCode, status);
  const schema = detailSchemas[code as keyof typeof detailSchemas];
  // The API sends the details as they are, so nothing may stand beside what
  // the contract names: not the right pattern, a hidden test or our answer.
  if (schema) assert.deepEqual(schema.parse(error.details), error.details);
  return error.details as T;
}

const waitsFor = async (promise: Promise<unknown>) =>
  (
    await refused<{ waitingFor: { assignmentId: string } }>(
      promise,
      CODES.itemLocked,
    )
  ).waitingFor.assignmentId;

/* ---------------------------------------------------------------- the order */

const NOTHING_HELD = {
  hideTopics: false,
  partOneFiles: null,
  quickCheck: null,
  answerAfterPass: false,
};

void test("a lab outside any challenge costs two lookups, a manager none", async () => {
  const { gates, queries, open } = setup();
  assert.deepEqual(await open(OTHER), NOTHING_HELD);
  // Its challenge, and a quick check that may be holding it.
  assert.equal(queries.length, 2);
  await gates.openLab(staff, D2_TALLY!, { isManager: true });
  assert.equal(queries.length, 2);
});

void test("staff are never gated, enrolled or credited", async () => {
  const { gates, state, writes } = setup({
    prerequisite: samplePrerequisite({ courseId: WARM_UP }),
  });
  state.warmUp = { passed: 0, total: 5 };
  for (const id of [TWINS!, M_TALLY!, LADDER!, CHECK!])
    assert.deepEqual(
      await gates.openLab(staff, id, { isManager: true }),
      NOTHING_HELD,
    );
  assert.deepEqual(writes(), []);
});

void test("an unpublished challenge gates nothing and hides nothing", async () => {
  const { gates, state, writes, open } = setup();
  state.status = "draft";
  for (const id of [TWINS!, D2_TALLY!, LADDER!])
    assert.equal((await open(id)).hideTopics, false);
  assert.equal((await gates.hiddenTopics(learner, [D2_TALLY!])).size, 0);
  assert.deepEqual(writes(), []);
});

void test("the first open starts the challenge on the learner's own date", async () => {
  const { state, open } = setup();
  await open(P1!);
  assert.deepEqual(
    state.enrolments.map((e) => [e.phase_key, e.started_on]),
    [["first", "2026-12-25"]],
  );
});

void test("a read the learner did not ask for starts nothing, but keeps every door", async () => {
  const { gates, open, pass, writes } = setup();
  const read = (id: string) =>
    gates.openLab(learner, id, { isManager: false, starts: false });
  await read(P1!);
  assert.equal(await waitsFor(read(TWINS!)), P1);
  pass([P1!]);
  await read(P1!);
  assert.deepEqual(writes(), []);
  await open(P1!);
  assert.equal(writes().length, 1);
});

void test("two simultaneous first opens keep one enrolment", async () => {
  const { state, open } = setup();
  await Promise.all([open(P1!), open(P1!)]);
  assert.equal(state.enrolments.length, 1);
});

void test("an item is locked until what comes before has a pass, and a refusal starts nothing", async () => {
  const { open, pass, writes } = setup();
  assert.equal(await waitsFor(open(TWINS!)), P1);
  assert.equal(await waitsFor(open(P2!)), P1);
  assert.deepEqual(writes(), []);
  pass([P1!]);
  // The Part 2 of item 1 is not passed and does not hold item 3 back.
  await open(TWINS!);
  await open(P2!);
});

void test("a pass our server is still checking opens the next item", async () => {
  const { open, pass } = setup();
  pass([P1!], {
    firstPassedAt: null,
    serverPassed: false,
    pendingPass: true,
  });
  await open(TWINS!);
});

void test("an unavailable earlier item does not block", async () => {
  const { state, open } = setup();
  state.unpublishedLabs.add(P1!);
  await open(TWINS!);
  state.unpublishedLabs.clear();
  state.lessons[0]!.is_published = false; // Day 1's lesson
  state.lessons[1]!.is_published = true;
  await refused(open(D2_TALLY!), CODES.pickRequired);
});

void test("a passed item stays open wherever a later import puts it", async () => {
  const { state, open, pass, writes } = setup({
    prerequisite: samplePrerequisite({ courseId: WARM_UP }),
  });
  state.warmUp = { passed: 0, total: 5 };
  pass([TWINS!, M_TALLY!]);
  const moved = state.items.find((row) => row.assignment_id === TWINS)!;
  Object.assign(moved, { phase_key: "second", day: 4, position: 9 });
  await open(TWINS!);
  await open(M_TALLY!); // no clock, no pick
  assert.deepEqual(writes(), [], "the prerequisite is not met: nothing starts");
  state.warmUp = { passed: 5, total: 5 };
  await open(TWINS!);
  assert.deepEqual(
    state.enrolments.map((e) => e.phase_key),
    ["first"],
  );
});

void test("every item waits for the prerequisite", async () => {
  const { state, gates, open, writes } = setup({
    prerequisite: samplePrerequisite({ courseId: WARM_UP }),
  });
  state.warmUp = { passed: 4, total: 5 };
  await assert.rejects(open(P1!), {
    message: "It opens after the 3 Days or the quick check.",
  });
  for (const id of [P1!, TWINS!, D2_TALLY!, LADDER!, CHECK!]) {
    const details = await refused(open(id), CODES.prerequisite);
    assert.equal(details.courseSlug, "warm-up");
    assert.equal(details.needed, 5);
    assert.equal(details.met, false);
  }
  await refused(gates.start(learner, sample.slug), CODES.prerequisite);
  assert.deepEqual(writes(), []);
  state.warmUp = { passed: 5, total: 5 };
  await open(P1!);
});

void test("a first course that is gone or has no questions keeps Day 1 closed", async () => {
  const before = { prerequisite: samplePrerequisite({ courseId: WARM_UP }) };
  const empty = setup(before);
  empty.state.warmUp = { passed: 0, total: 0 };
  const details = await refused(empty.open(P1!), CODES.prerequisite);
  assert.deepEqual([details.total, details.met], [0, false]);

  const gone = setup(before);
  gone.state.warmUp = { passed: 5, total: 5 };
  gone.courses[1]!.deleted_at = new Date();
  assert.equal(
    (await refused(gone.open(P1!), CODES.prerequisite)).courseTitle,
    null,
  );
  assert.deepEqual(gone.writes(), []);
});

void test("whoever passed the quick check stays in, whatever happens to that course", async () => {
  const { state, courses, open } = setup({
    prerequisite: samplePrerequisite({ courseId: WARM_UP }),
  });
  state.checks = [{ questions: [], finished_at: new Date(), passed: true }];
  await open(P1!);
  courses[1]!.deleted_at = new Date();
  state.enrolments = [];
  await open(P1!);
  state.checks = [{ questions: [], finished_at: new Date(), passed: false }];
  state.enrolments = [];
  await refused(open(P1!), CODES.prerequisite);
});

void test("the answer of a mock or final day waits for a pass, others follow the lab", async () => {
  const { state, open, pass } = setup();
  pass([P1!, M_TALLY!, FINAL_A!]);
  state.enrolments = [];
  assert.equal((await open(P1!)).answerAfterPass, false);
  assert.equal((await open(M_TALLY!)).answerAfterPass, true);
  assert.equal((await open(FINAL_A!)).answerAfterPass, true);
});

void test("someone already solving is not asked for the prerequisite again", async () => {
  const { state, open, pass } = setup({
    prerequisite: samplePrerequisite({ courseId: WARM_UP }),
  });
  state.warmUp = { passed: 5, total: 5 };
  await open(P1!);
  pass([P1!]);
  state.warmUp = { passed: 5, total: 6 }; // staff added a lab to that course
  await open(TWINS!);
});

void test("a planned start with no pass still needs the prerequisite", async () => {
  const { gates, database, state, open } = setup({
    prerequisite: samplePrerequisite({ courseId: WARM_UP }),
  });
  state.warmUp = { passed: 4, total: 5 };
  await gates.planStart(database, learner.id, CHALLENGE, "2027-01-04");
  await refused(open(P1!), CODES.prerequisite);
});

void test("a later phase is locked until the learner commits to it", async () => {
  const { open, state, pass } = setup();
  const details = await refused(open(LADDER!), CODES.phaseLocked);
  assert.deepEqual(details.missing, ["complete", "patterns"]);
  assert.equal(details.found, 0);
  assert.equal(details.needed, 1);
  assert.equal(details.phaseTitle, "Later days");
  await assert.rejects(open(LADDER!), {
    message: "It opens after Day 3 and 1 pattern.",
  });
  pass(FIRST_PHASE);
  await refused(open(FINAL_A!), CODES.phaseLocked);
  assert.deepEqual(state.enrolments, []);
});

void test("a pattern check opens only after the rest of its phase, and blocks nothing", async () => {
  const { open, pass } = setup();
  pass(FIRST_PHASE.slice(0, -1));
  await waitsFor(open(CHECK!));
  pass(FIRST_PHASE);
  // Checks are always hidden.
  await refused(open(CHECK!), CODES.pickRequired);
});

void test("a mock day asks in order: phase, order, clock, pick", async () => {
  const { gates, state, open, pass, setNow } = setup();
  await waitsFor(open(M_TALLY!));
  await waitsFor(gates.startMock(learner, sample.slug, 3));
  assert.deepEqual(state.enrolments, []);
  pass([P1!, TWINS!, D2_TALLY!, D2_TWINS!, D2_FRAME!]);

  const details = await refused(open(M_TALLY!), CODES.mockStart);
  assert.deepEqual(
    [details.day, details.minutes, details.problems],
    [3, 60, 3],
  );
  assert.equal(state.enrolments.length, 1, "reaching it starts the challenge");

  const clock = await gates.startMock(learner, sample.slug, 3);
  assert.deepEqual(challengeMockStartSchema.parse(clock), clock);
  assert.equal(clock.endsAt, "2026-12-24T21:00:00.000Z");
  setNow("2026-12-25T09:00:00Z");
  assert.deepEqual(await gates.startMock(learner, sample.slug, 3), clock);
  assert.equal(state.mocks.length, 1);

  await refused(open(M_TALLY!), CODES.pickRequired);
  // The next problem of the day still waits its turn.
  assert.equal(await waitsFor(open(M_TWINS!)), M_TALLY);
});

void test("a mock clock starts when the day's first problem is open or passed", async () => {
  const before = [P1!, TWINS!, D2_TALLY!, D2_TWINS!]; // D2_FRAME is not passed
  const start = (run: ReturnType<typeof setup>) =>
    run.gates.startMock(learner, sample.slug, 3);

  const first = setup();
  first.pass([...before, M_TALLY!]);
  await start(first);
  assert.equal(await waitsFor(first.open(M_TWINS!)), D2_FRAME);

  const second = setup();
  second.pass([...before, M_TWINS!]);
  assert.equal(await waitsFor(start(second)), D2_FRAME);
  assert.deepEqual(second.state.mocks, []);
});

void test("a passed problem does not start a later phase's mock", async () => {
  const { gates, state, pass } = setup({
    dayPlan: sample.dayPlan.map((day) =>
      day.day === 5 ? { ...day, kind: "mock", minutes: 30 } : day,
    ),
  });
  pass([...FIRST_PHASE, FINAL_A!]);
  await refused(gates.startMock(learner, sample.slug, 5), CODES.phaseLocked);
  assert.deepEqual(state.mocks, []);
});

void test("a clock starts only on a mock day", async () => {
  const { gates } = setup();
  await refused(
    gates.startMock(learner, sample.slug, 2),
    "CHALLENGE_MOCK_NOT_FOUND",
    404,
  );
});

/* ----------------------------------------------------------- pattern picks */

const reason = "I can see a running count in this one.";

void test("a hidden item asks for a pick, then opens", async () => {
  const { gates, state, open, pass } = setup();
  pass([P1!, TWINS!]);
  const details = await refused<{ options: Row[]; statement: string }>(
    open(D2_TALLY!),
    CODES.pickRequired,
  );
  assert.equal(details.statement, "Count the apples.");

  const answer = await gates.lockPick(learner, D2_TALLY!, {
    patternKey: "twins",
    reason,
  });
  assert.deepEqual(patternPickResponseSchema.parse(answer), answer);
  assert.equal(answer.correct, null);
  assert.deepEqual(
    [state.picks[0]!.right_key, state.picks[0]!.correct],
    ["tally", false],
  );
  assert.equal((await open(D2_TALLY!)).hideTopics, true);
  await refused(
    gates.lockPick(learner, D2_TALLY!, { patternKey: "tally", reason }),
    CODES.pickLocked,
  );
});

void test("the choices are listed in the file's pattern order whatever is right", async () => {
  const { state, open, pass } = setup();
  pass([P1!, TWINS!]);
  const row = state.items.find((i) => i.assignment_id === D2_TALLY)!;
  row.pick_options = ["frame", "tally", "twins"];
  for (const right of ["frame", "twins", "tally"]) {
    row.pattern_key = right;
    const details = await refused<{ options: { key: string }[] }>(
      open(D2_TALLY!),
      CODES.pickRequired,
    );
    assert.deepEqual(
      details.options.map((option) => option.key),
      ["tally", "twins", "frame"],
    );
  }
});

void test("a pick is only for a hidden problem that is reachable and not passed", async () => {
  const { gates, state, pass } = setup();
  const pick = (id: string, patternKey = "tally") =>
    gates.lockPick(learner, id, { patternKey, reason });
  await refused(pick(P1!), "CHALLENGE_PICK_NOT_NEEDED", 400);
  // Locked first: a wrong key must not tell which keys are offered.
  await waitsFor(pick(D2_TALLY!, "nonsense"));
  await refused(pick(FINAL_A!), CODES.phaseLocked);
  await refused(pick(OTHER), "CHALLENGE_NOT_FOUND", 404);
  pass([P1!, TWINS!]);
  await refused(pick(D2_TALLY!, "nonsense"), "CHALLENGE_PICK_UNKNOWN", 400);
  state.scope = null;
  await refused(pick(D2_TALLY!), "COURSE_ACCESS_REQUIRED", 403);
  state.scope = { sectionIds: null };
  pass([D2_TALLY!]);
  await refused(pick(D2_TALLY!), CODES.pickLocked);
  assert.deepEqual(state.picks, []);
});

/* ------------------------------------------------------------ hidden topics */

void test("topics stay blank for a hidden item until a real pass", async () => {
  const { gates, state, service, pass } = setup();
  const learnerService = service();
  const lesson = facts.assignments.get(D2_TALLY!)!.lessonId;
  const topicsIn = async (list: Promise<{ items: Row[] }>) =>
    new Map((await list).items.map((item) => [item.assignmentId, item.topics]));
  pass([P1!, TWINS!]);
  pass([D2_TWINS!], { firstPassedAt: null, pendingPass: true });
  state.picks.push({ user_id: learner.id, assignment_id: D2_TALLY });

  const lists = [
    await topicsIn(learnerService.listCoursePractice(learner, COURSE)),
    await topicsIn(learnerService.listLecturePractice(learner, COURSE, lesson)),
  ];
  for (const topics of lists) {
    assert.deepEqual(topics.get(D2_TALLY), []);
    assert.deepEqual(topics.get(D2_TWINS), [], "a pending check still hides");
  }
  assert.deepEqual(lists[0]!.get(P1), ["secret-topic"], "not a hidden item");
  assert.deepEqual(
    lists[0]!.get(OTHER),
    ["secret-topic"],
    "the same exercise, placed elsewhere",
  );
  assert.deepEqual(
    (await learnerService.getPractice(learner, D2_TALLY!)).exercise.topics,
    [],
  );
  assert.equal(
    (await gates.openLab(learner, D2_TWINS!, { isManager: false })).hideTopics,
    true,
  );

  const forStaff = await topicsIn(
    learnerService.listCoursePractice(staff, COURSE),
  );
  assert.deepEqual(forStaff.get(D2_TALLY), ["secret-topic"]);

  pass([D2_TALLY!]);
  assert.deepEqual(
    (await learnerService.getPractice(learner, D2_TALLY!)).exercise.topics,
    ["secret-topic"],
  );
});

void test("nothing about a hidden item gives the answer away", async () => {
  const { gates, state, service, pass } = setup();
  const learnerService = service();
  pass([P1!, TWINS!]);
  const leaks = /secret-topic|correct|rightKey|right_key|pattern_key/;
  const refusal = await learnerService
    .getPractice(learner, D2_TALLY!)
    .catch((error: AppError) => error);
  assert.equal((refusal as AppError).code, CODES.pickRequired);
  assert.doesNotMatch(JSON.stringify(refusal), leaks);
  await gates.lockPick(learner, D2_TALLY!, { patternKey: "twins", reason });
  const payload = await learnerService.getPractice(learner, D2_TALLY!);
  codingLessonSchema.parse(payload);
  assert.doesNotMatch(JSON.stringify(payload), leaks);
  assert.equal(state.picks.length, 1);
});

/* ------------------------------------------------- the learner's own doors */

const attemptId = (n: number) =>
  `0190b0a0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const sent = {
  versionId: versionOf(TWINS!),
  suiteHash: "hash",
  files: [{ path: "index.js", content: "return 1" }],
  results: [{ id: "a", passed: false }],
};

void test("every door refuses a locked lab before it gives or keeps anything", async () => {
  const { service, sealKey, writes } = setup();
  const s = service();
  const envelope = sealAttempt(
    {
      ...sent,
      assignmentId: TWINS!,
      attemptId: attemptId(2),
      durationMs: 1,
      madeAt: "2026-12-24T10:00:00.000Z",
      nodeVersion: "24",
    },
    sealKey,
  );
  for (const door of [
    () => s.getPractice(learner, TWINS!),
    () => s.editorLabFiles(learner, TWINS!),
    () => s.saveDraft(learner, TWINS!, sent),
    () => s.submit(learner, TWINS!, sent),
    () => s.sendAttempt(learner, TWINS!, { envelope }),
    () => s.solution(learner, TWINS!),
  ])
    await refused(door(), CODES.itemLocked);
  assert.deepEqual(writes(), []);
});

void test("a retry of a stored attempt is answered though the lab is locked now", async () => {
  const { service, sealKey, state } = setup();
  const s = service();
  state.submissions.push({
    id: "90000000-0000-4000-8000-000000000001",
    user_id: learner.id,
    assignment_id: TWINS,
    attempt_id: attemptId(1),
    status: "checked",
    passed: false,
    passed_count: 0,
    total_count: 1,
    client_passed: false,
    server_rerun: false,
    results: [],
    files: sent.files,
  });
  const web = await s.submit(learner, TWINS!, {
    ...sent,
    attemptId: attemptId(1),
  });
  assert.equal(web.attemptId, attemptId(1));
  const envelope = sealAttempt(
    {
      ...sent,
      assignmentId: TWINS!,
      attemptId: attemptId(1),
      durationMs: 1,
      madeAt: "2026-12-24T10:00:00.000Z",
      nodeVersion: "24",
    },
    sealKey,
  );
  const editor = await s.sendAttempt(learner, TWINS!, { envelope });
  assert.equal(editor.attemptId, attemptId(1));
  await refused(
    s.submit(learner, TWINS!, { ...sent, attemptId: attemptId(3) }),
    CODES.itemLocked,
  );
});

void test("the solution of a hidden item waits for the pick, even when it is always open", async () => {
  const { gates, state, service, pass } = setup();
  const s = service();
  state.solutionPolicy = "always";
  pass([P1!, TWINS!]);
  await refused(s.solution(learner, D2_TALLY!), CODES.pickRequired);
  await gates.lockPick(learner, D2_TALLY!, { patternKey: "tally", reason });
  const shown = await s.solution(learner, D2_TALLY!);
  assert.equal(shown.files[0]!.content, "// answer");
});

void test("a Part 2 starts from the passing Part 1 code, without saving it", async () => {
  const { service, state, pass, writes } = setup();
  const s = service();
  pass([P1!]);
  const submission = (content: string, more: Row) => ({
    user_id: learner.id,
    assignment_id: P1,
    status: "checked",
    passed: true,
    files: [
      { path: "index.js", content },
      { path: "lib.js", content: "changed" },
      { path: "extra.js", content: "not in Part 2" },
    ],
    ...more,
  });
  state.submissions.push(
    submission("// part one", {}),
    submission("// broke it", { passed: false }),
  );
  const given = {
    versionId: versionOf(P2!),
    files: [{ path: "index.js", content: "// part one" }],
    updatedAt: "1970-01-01T00:00:00.000Z",
  };
  const page = await s.getPractice(learner, P2!);
  codingLessonSchema.parse(page);
  assert.deepEqual(page.draft, given);
  const files = await s.editorLabFiles(learner, P2!);
  editorLabFilesSchema.parse(files);
  assert.deepEqual(files.draft, given);
  assert.ok(!writes().some((q) => q.sql.includes('"coding_drafts"')));
  // Still being checked, but the learner's own run passed: it counts.
  state.submissions.push(
    submission("// newer", {
      status: "checking",
      passed: false,
      client_passed: true,
    }),
  );
  assert.equal(
    (await s.getPractice(learner, P2!)).draft!.files[0]!.content,
    "// newer",
  );
  state.drafts.push({
    user_id: learner.id,
    assignment_id: P2,
    exercise_version_id: versionOf(P2!),
    files: [{ path: "index.js", content: "// my own" }],
    updated_at: new Date("2026-12-24T10:00:00Z"),
  });
  assert.equal(
    (await s.getPractice(learner, P2!)).draft!.files[0]!.content,
    "// my own",
  );
});

void test("a first-ever submit starts the challenge and its pass counts", async () => {
  const { service, state } = setup();
  state.kind = "web"; // counted on the learner's own report
  await service().submit(learner, P1!, {
    ...sent,
    versionId: versionOf(P1!),
    attemptId: attemptId(9),
    results: [{ id: "a", passed: true }],
  });
  assert.equal(state.enrolments.length, 1);
  assert.ok(
    (state.enrolments[0]!.created_at as Date) <=
      (state.submissions[0]!.received_at as Date),
    "the start is not later than the attempt that made it",
  );
  assert.deepEqual(
    state.solves.map((row) => row.assignment_id),
    [P1],
  );
});

/* ------------------------------------------------------------------ starting */

void test("start twice keeps one enrolment", async () => {
  const { gates, state, setNow } = setup();
  const first = await gates.start(learner, sample.slug);
  assert.deepEqual(challengeEnrolmentSchema.parse(first), first);
  assert.deepEqual(first, { phaseKey: "first", startedOn: "2026-12-25" });
  setNow("2026-12-30T10:00:00Z");
  assert.deepEqual(await gates.start(learner, sample.slug), first);
  assert.equal(state.enrolments.length, 1);
});

void test("start needs Day 1's lesson to be open to the learner", async () => {
  const { gates, state } = setup();
  state.scope = null;
  await refused(
    gates.start(learner, sample.slug),
    "COURSE_ACCESS_REQUIRED",
    403,
  );
  state.lessons[0]!.is_preview = true;
  await gates.start(learner, sample.slug);
});

void test("a draft or unknown challenge is not found by learners", async () => {
  const { gates, state } = setup();
  await refused(gates.start(learner, "no-such"), "CHALLENGE_NOT_FOUND", 404);
  state.status = "draft";
  await refused(gates.start(learner, sample.slug), "CHALLENGE_NOT_FOUND", 404);
});

void test("a phase old passes already finish is recorded as it starts", async () => {
  for (const begin of [
    (run: ReturnType<typeof setup>) => run.open(P1!),
    (run: ReturnType<typeof setup>) => run.gates.start(learner, sample.slug),
    (run: ReturnType<typeof setup>) =>
      run.gates.planStart(run.database, learner.id, CHALLENGE, "2027-01-04"),
  ]) {
    const run = setup();
    run.pass(FIRST_PHASE);
    await begin(run);
    assert.deepEqual(
      run.state.completions.map((row) => row.phase_key),
      ["first"],
    );
    assert.equal(run.state.events.length, 1);
  }
});

void test("committing records an earlier phase an import left complete", async () => {
  const { gates, state, pass } = setup();
  state.enrolments.push({
    user_id: learner.id,
    phase_key: "first",
    started_on: "2026-12-01",
  });
  state.picks.push({
    user_id: learner.id,
    right_key: "tally",
    found_at: new Date(),
  });
  state.picks.push({
    user_id: learner.id,
    right_key: "tally",
    found_at: new Date(),
  });
  pass(FIRST_PHASE);
  await gates.startPhase(learner, sample.slug, "second");
  assert.deepEqual(
    state.completions.map((row) => row.phase_key),
    ["first"],
  );
});

void test("committing needs the earlier phase complete and its patterns found", async () => {
  const { gates, state, pass } = setup();
  const commit = () => gates.startPhase(learner, sample.slug, "second");
  const find = (id: string, right_key: string) =>
    state.picks.push({
      user_id: learner.id,
      assignment_id: id,
      right_key,
      found_at: new Date(),
    });
  await refused(
    gates.startPhase(learner, sample.slug, "first"),
    "CHALLENGE_PHASE_NOT_FOUND",
    404,
  );
  pass(FIRST_PHASE);
  find(D2_TALLY!, "tally");
  let details = await refused(commit(), CODES.phaseLocked);
  assert.deepEqual(details.missing, ["patterns"]);
  find(M_TALLY!, "tally");
  pass([M_FRAME!], { serverPassed: false });
  details = await refused(commit(), CODES.phaseLocked);
  assert.deepEqual(details.missing, ["complete"]);
  assert.equal(details.found, 1);
  pass([M_FRAME!]);
  assert.deepEqual(await commit(), {
    phaseKey: "second",
    startedOn: "2026-12-25",
  });
  assert.deepEqual(await commit(), {
    phaseKey: "second",
    startedOn: "2026-12-25",
  });
  assert.equal(state.enrolments.length, 1);
});

void test("a phase finished once stays finished when an import adds to it", async () => {
  const { gates, state } = setup();
  state.completions.push({ user_id: learner.id, phase_key: "first" });
  for (const n of [0, 1])
    state.picks.push({
      user_id: learner.id,
      assignment_id: n,
      right_key: "tally",
      found_at: new Date(),
    });
  await gates.startPhase(learner, sample.slug, "second");
});

void test("planStart moves a future start and a past one with no day done", async () => {
  const { gates, database, state, pass } = setup();
  const plan = (date: string, phase?: string) =>
    gates.planStart(database, learner.id, CHALLENGE, date, phase);
  assert.deepEqual(await plan("2027-01-04"), { ok: true });
  const made = state.enrolments[0]!.created_at;
  assert.deepEqual(await plan("2027-01-11"), { ok: true }); // future
  assert.equal(state.enrolments[0]!.started_on, "2027-01-11");
  state.enrolments[0]!.started_on = "2026-12-01";
  pass([P1!]); // Day 1 still has an unpassed problem
  assert.deepEqual(await plan("2027-01-18"), { ok: true });
  assert.equal(state.enrolments[0]!.created_at, made);
  state.enrolments[0]!.started_on = "2026-12-01";
  pass([P1!, TWINS!]); // Day 1 done: the Part 2 is not needed
  assert.deepEqual(await plan("2027-01-25"), {
    ok: false,
    reason: "already_counting",
  });
  assert.equal(state.enrolments[0]!.started_on, "2026-12-01");
  assert.deepEqual(await plan("2027-01-25", "second"), {
    ok: false,
    reason: "phase_locked",
  });
  assert.equal(state.enrolments.length, 1);
});

void test("cancelPlannedStart removes a start with nothing solved, else moves it to today", async () => {
  const { gates, database, state } = setup();
  const plan = (date: string) =>
    gates.planStart(database, learner.id, CHALLENGE, date);
  const cancel = () =>
    gates.cancelPlannedStart(database, learner.id, CHALLENGE);
  await plan("2027-01-04");
  await cancel();
  assert.equal(state.enrolments.length, 0);
  await plan("2027-01-04");
  state.solves.push({ user_id: learner.id, assignment_id: P1 });
  await cancel();
  assert.equal(state.enrolments[0]!.started_on, "2026-12-25");
});

/* ------------------------------------------------ found by the reviewer */

/** Day 2's second problem made the "make it fast" part of its first. */
const partTwo = (hidePattern: boolean) => ({
  items: sample.items.map((item) =>
    item.assignmentId === D2_TWINS
      ? {
          ...item,
          patternKey: "tally",
          hidePattern,
          partOneAssignmentId: D2_TALLY,
        }
      : item,
  ),
});

void test("a Part 2 never asks for a pick", async () => {
  const { gates, state, open, pass } = setup(partTwo(true));
  const pick = (id: string) =>
    gates.lockPick(learner, id, { patternKey: "tally", reason });
  pass([P1!, TWINS!]);
  await pick(D2_TALLY!);
  pass([D2_TALLY!], { firstPassedAt: null, pendingPass: true });
  assert.equal((await open(D2_TWINS!)).hideTopics, true);
  await refused(pick(D2_TWINS!), "CHALLENGE_PICK_NOT_NEEDED", 400);
  pass([D2_TALLY!]);
  assert.equal((await open(D2_TWINS!)).hideTopics, false);
  assert.equal(state.picks.length, 1);
});

void test("a Part 2's topics wait for its Part 1 or itself", async () => {
  for (const hidden of [true, false]) {
    const { service, pass } = setup(partTwo(hidden));
    const s = service();
    const topics = async () =>
      (await s.listCoursePractice(learner, COURSE)).items.find(
        (item) => item.assignmentId === D2_TWINS,
      )!.topics;
    pass([P1!, TWINS!]);
    assert.deepEqual(await topics(), [], `hidePattern ${hidden}`);
    pass([D2_TWINS!]);
    assert.deepEqual(await topics(), ["secret-topic"], "passed itself");
    pass([D2_TWINS!], { firstPassedAt: null });
    pass([D2_TALLY!]);
    assert.deepEqual(await topics(), ["secret-topic"]);
    assert.deepEqual(
      (await s.getPractice(learner, D2_TWINS!)).exercise.topics,
      ["secret-topic"],
    );
  }
});

void test("labs a learner cannot open never keep a phase from finishing", async () => {
  for (const hide of [
    (state: ReturnType<typeof setup>["state"]) =>
      state.unpublishedLabs.add(P1!),
    (state: ReturnType<typeof setup>["state"]) => state.deletedLabs.add(P1!),
  ]) {
    const { gates, state, pass } = setup();
    hide(state);
    pass(FIRST_PHASE.filter((id) => id !== P1));
    state.enrolments.push({
      user_id: learner.id,
      phase_key: "first",
      started_on: "2026-12-01",
    });
    state.picks.push({
      user_id: learner.id,
      right_key: "tally",
      found_at: new Date(),
    });
    state.picks.push({
      user_id: learner.id,
      right_key: "tally",
      found_at: new Date(),
    });
    await gates.startPhase(learner, sample.slug, "second");
    assert.deepEqual(
      state.completions.map((row) => row.phase_key),
      ["first"],
    );
  }
});

void test("a phase with nothing left to open is not complete", async () => {
  const { gates, state } = setup();
  for (const lesson of state.lessons.slice(0, 3)) lesson.is_published = false;
  const details = await refused(
    gates.startPhase(learner, sample.slug, "second"),
    CODES.phaseLocked,
  );
  assert.deepEqual(details.missing, ["complete", "patterns"]);
});

void test("a day counts without the lab nobody can open", async () => {
  const { gates, database, state, pass } = setup();
  const plan = () =>
    gates.planStart(database, learner.id, CHALLENGE, "2027-01-04");
  await plan();
  state.enrolments[0]!.started_on = "2026-12-01";
  state.unpublishedLabs.add(P1!);
  pass([TWINS!]);
  assert.deepEqual(await plan(), { ok: false, reason: "already_counting" });
});

void test("a Part 2 with no Part 1 to open waits its turn, without crashing", async () => {
  for (const lose of [
    (run: ReturnType<typeof setup>) => run.state.unpublishedLabs.add(D2_TALLY!),
    (run: ReturnType<typeof setup>) =>
      (run.state.items = run.state.items.filter(
        (row) => row.assignment_id !== D2_TALLY,
      )),
  ]) {
    const run = setup(partTwo(true));
    lose(run);
    assert.equal(await waitsFor(run.open(D2_TWINS!)), P1);
    run.pass([P1!, TWINS!]);
    await run.open(D2_TWINS!);
  }
});

void test("a mock's clock needs the course before Day 1", async () => {
  const { gates, state, pass } = setup({
    prerequisite: samplePrerequisite({ courseId: WARM_UP }),
  });
  state.warmUp = { passed: 0, total: 5 };
  pass([M_TALLY!]);
  await refused(gates.startMock(learner, sample.slug, 3), CODES.prerequisite);
  assert.deepEqual(state.mocks, []);
});

void test("an import between two reads answers not found, never a crash", async () => {
  const { gates, state, open, writes } = setup();
  state.vanished = D2_TALLY!;
  await refused(open(D2_TALLY!), "CODING_ASSIGNMENT_NOT_FOUND", 404);
  await refused(
    gates.lockPick(learner, D2_TALLY!, { patternKey: "tally", reason }),
    "CODING_ASSIGNMENT_NOT_FOUND",
    404,
  );
  assert.deepEqual(writes(), []);
});

void test("a mock day counts only the problems that can be opened", async () => {
  const { state, open, pass } = setup();
  state.unpublishedLabs.add(M_TWINS!);
  pass([P1!, TWINS!, D2_TALLY!, D2_TWINS!, D2_FRAME!]);
  const details = await refused(open(M_TALLY!), CODES.mockStart);
  assert.equal(details.problems, 2);
});
