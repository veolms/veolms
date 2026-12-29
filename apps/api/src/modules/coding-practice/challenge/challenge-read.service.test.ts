import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import {
  assignmentChallengeResponseSchema,
  challengeMeResponseSchema,
  challengeOverviewResponseSchema,
  challengePatternsResponseSchema,
  courseChallengeResponseSchema,
  myChallengesResponseSchema,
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

import { createChallengeRead } from "./challenge-read.service.ts";
import { dayCount } from "./challenge.presenters.ts";
import { addDays } from "./challenge.rules.ts";
import {
  beforeLab,
  beforeLesson,
  sampleDefinition,
  sampleFacts,
  samplePrerequisite,
} from "./challenge.sample.ts";

/* A made-up world over `sampleDefinition()`, answered by a fake database. */

const TODAY = "2026-12-24";
const NOW = new Date(`${TODAY}T12:00:00Z`);
const CHALLENGE_ID = "40000000-0000-4000-8000-000000000001";
const COURSE_ID = "30000000-0000-4000-8000-000000000001";
const BEFORE_ID = "30000000-0000-4000-8000-000000000002";
const USER = { id: "50000000-0000-4000-8000-000000000001", roles: [] };
const STAFF = { id: "50000000-0000-4000-8000-000000000002", roles: ["admin"] };

interface Pass {
  /** Days before today of the first pass; left out: no first pass yet. */
  first?: number;
  last?: number;
  /** Our server has confirmed it. Default true. */
  server?: boolean;
  pending?: boolean;
  solutionViewed?: boolean;
}

interface World {
  definition: ChallengeDefinition;
  status: "draft" | "published";
  /** By lab number: 1 to 12 the items, 13 to 15 the pattern checks. */
  passes: Record<number, Pass>;
  /** Phase key to the date it started. */
  started: Record<string, string>;
  /** Lab numbers picked rightly; `found` when the pick became a find. */
  picks: Record<number, { found: boolean }>;
  completed: string[];
  prerequisite?: { passed: number; total: number };
  checks?: unknown[];
  learned: Record<string, { seconds: number; goalMet: boolean }>;
  /** Labs, by number, that are not published. */
  unpublished?: number[];
}

const world = (overrides: Partial<World> = {}): World => ({
  definition: sampleDefinition(),
  status: "published",
  passes: {},
  started: {},
  picks: {},
  completed: [],
  learned: {},
  ...overrides,
});

const at = (daysAgo: number) =>
  new Date(`${addDays(TODAY, -daysAgo)}T10:00:00Z`);

function labs(definition: ChallengeDefinition) {
  const facts = sampleFacts(definition);
  return [
    ...definition.items.map((item) => ({
      assignmentId: item.assignmentId,
      phase_key: definition.phases.find(
        (p) => item.day >= p.fromDay && item.day <= p.toDay,
      )!.key,
      is_check: false,
      day: item.day as number | null,
      position: item.position,
      pattern_key: item.patternKey,
      part_key: item.partKey ?? null,
      stage: item.stage ?? null,
      problem_type: item.type,
      hide_pattern: item.hidePattern,
      part_one_assignment_id: item.partOneAssignmentId ?? null,
    })),
    ...definition.patternChecks.map((check) => ({
      assignmentId: check.assignmentId,
      phase_key: check.phaseKey,
      is_check: true,
      day: null,
      position: check.position,
      pattern_key: check.patternKey,
      part_key: null,
      stage: null,
      problem_type: check.type,
      hide_pattern: true,
      part_one_assignment_id: null,
    })),
  ].map(({ assignmentId, ...row }, i) => ({
    ...row,
    assignment_id: assignmentId,
    challenge_id: CHALLENGE_ID,
    pick_options: [],
    exercise_id: assignmentId,
    lesson_id: facts.assignments.get(assignmentId)!.lessonId,
    version_id: assignmentId,
    // Unique, so a leak walk can match it exactly.
    title: `Problem number ${i + 1}`,
    kind: "function",
    difficulty: "medium",
    estimated_minutes: 20,
    topics: [],
    entry: {},
    deleted: false,
    has_tests: true,
    lesson_published: true,
  }));
}

function setup(w: World) {
  const items = labs(w.definition).map((item, i) =>
    w.unpublished?.includes(i + 1) ? { ...item, version_id: null } : item,
  );
  const id = (lab: number) => items[lab - 1]!.assignment_id;
  const challenge = {
    id: CHALLENGE_ID,
    course_id: COURSE_ID,
    slug: w.definition.slug,
    status: w.status,
    definition: w.definition,
    published_at: null,
    created_at: NOW,
    updated_at: NOW,
  };
  const states = items.map((item, i) => {
    const pass = w.passes[i + 1];
    const first = pass?.first === undefined ? null : at(pass.first);
    return {
      assignmentId: item.assignment_id,
      firstPassedAt: first,
      solutionViewedAt: pass?.solutionViewed ? at(0) : null,
      pendingPass: pass?.pending ?? false,
      serverPassed: first !== null && (pass?.server ?? true),
      lastPassedAt: pass?.last === undefined ? first : at(pass.last),
    };
  });
  const enrolments = Object.entries(w.started).map(([phase_key, date]) => ({
    phase_key,
    started_on: date,
    created_at: new Date(`${date}T00:00:00Z`),
  }));

  const answer = ({ sql, parameters }: CompiledQuery): unknown[] => {
    const has = (text: string) => sql.includes(text);
    if (has("cross join lateral")) return states;
    if (has('from "coding_challenges" as "c" inner join'))
      return enrolments.length && w.status === "published" ? [challenge] : [];
    if (has('from "coding_challenge_items" as "i" inner join "coding_assi'))
      return items;
    if (has('from "coding_challenge_items" as "i" inner join "coding_chal')) {
      const item = items.find((i) => i.assignment_id === parameters[0]);
      return item ? [{ ...challenge, ...item }] : [];
    }
    if (has('from "coding_challenges"'))
      return parameters.some(
        (p) => p === challenge.id || p === challenge.slug || p === COURSE_ID,
      )
        ? [challenge]
        : [];
    if (has('from "coding_challenge_enrolments"')) return enrolments;
    if (has('from "coding_challenge_picks"'))
      return Object.entries(w.picks).map(([lab, pick]) => ({
        assignment_id: id(Number(lab)),
        picked_key: items[Number(lab) - 1]!.pattern_key,
        right_key: items[Number(lab) - 1]!.pattern_key,
        correct: true,
        locked_at: at(1),
        found_at: pick.found ? at(1) : null,
      }));
    if (has('from "coding_challenge_solves"')) return [];
    if (has('from "coding_challenge_completions"'))
      return w.completed.map((phase_key) => ({
        challenge_id: CHALLENGE_ID,
        phase_key,
        completed_at: at(1),
      }));
    if (has('from "coding_challenge_mock_starts"')) return [];
    if (has('"s"."first_passed_at"') && has('"e"."title"'))
      return Array.from({ length: w.prerequisite?.total ?? 0 }, (_, i) => ({
        assignment_id: beforeLab(i + 1),
        lesson_id: beforeLesson(i < 4 ? 1 : 2),
        title: `Question ${i + 1}`,
        kind: "function",
        difficulty: "easy",
        estimated_minutes: 10,
        first_passed_at: i < w.prerequisite!.passed ? at(1) : null,
        has_tests: true,
      }));
    if (has('from "coding_quick_checks"')) return w.checks ?? [];
    if (has('from "coding_assignments" as "a"')) {
      const item = items.find((i) => i.assignment_id === parameters[0]);
      return item ? [{ course_id: COURSE_ID, lesson_id: item.lesson_id }] : [];
    }
    return [];
  };
  class Driver extends DummyDriver {
    override async acquireConnection() {
      return {
        async *streamQuery() {},
        executeQuery: async <R>(query: CompiledQuery) =>
          ({ rows: answer(query) }) as QueryResult<R>,
      };
    }
  }
  const database = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new Driver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });

  const courses = new Map(
    [
      [COURSE_ID, "shop-course", "Shop course"],
      [BEFORE_ID, "before", "Before course"],
    ].map(([courseId, slug, title]) => [
      courseId!,
      {
        id: courseId!,
        slug: slug!,
        title: title!,
        status: "published",
        creator_id: null,
        deleted_at: null,
      },
    ]),
  );
  const lessons = [
    ...sampleFacts(w.definition).lessons.keys(),
    beforeLesson(1),
    beforeLesson(2),
  ].map((lessonId) => ({
    id: lessonId,
    title: `Lesson ${lessonId}`,
    is_published: true,
    is_preview: false,
    section_id: "s",
  }));
  const read = createChallengeRead({
    database,
    courseService: {
      findCourseById: async (courseId: string) => courses.get(courseId),
      getCourseContent: async () => ({
        lessons,
        sections: [],
        pricing: { pricing_type: "paid" },
        accessRule: null,
      }),
    } as never,
    accessService: {
      isCourseOpenToLearner: async () => true,
      getAccessScope: async () => ({ sectionIds: null }),
    } as never,
    learningDays: {
      read: async () => ({
        today: TODAY,
        timeZone: "UTC",
        goalSeconds: 3600,
        streak: 3,
        days: new Map(Object.entries(w.learned)),
      }),
    },
    clock: { now: () => NOW },
  });
  return { read, id, items };
}

/**
 * The answer as the contract reads it. A page skips a field it does not know,
 * so the check is made on what the server really made: nothing beside it.
 */
function exact<S extends z.ZodType>(schema: S, made: unknown): z.output<S> {
  const read = schema.parse(made);
  assert.deepEqual(read, made);
  return read;
}

async function me(w: World) {
  const { read, id } = setup(w);
  const response = exact(
    challengeMeResponseSchema,
    await read.me(USER, "sample-run"),
  );
  const views = [
    ...response.parts.flatMap((p) => p.stages.flatMap((s) => s.items)),
    ...response.dayPlan.flatMap((d) => d.otherItems),
  ];
  const view = (lab: number) => views.find((v) => v.assignmentId === id(lab))!;
  return { response, view, id, read };
}

/* ---------------------------------------------------------------- me */

void test("not started: Day 1's first problem is open and next, nothing else", async () => {
  const { response, view, id } = await me(world());
  assert.equal(response.status, "not_started");
  assert.deepEqual([response.dayNumber, response.days], [0, 3]);
  assert.equal(response.upNext?.item.assignmentId, id(1));
  assert.equal(view(1).state, "open");
  assert.equal(view(2).state, "locked");
  assert.equal(view(2).waitingFor?.assignmentId, id(1));
  assert.equal(view(10).state, "locked");
});

void test("a course before Day 1 that is not passed locks everything", async () => {
  const definition = sampleDefinition({
    prerequisite: samplePrerequisite({
      courseId: BEFORE_ID,
      minPassedPercent: 50,
    }),
  });
  const { response, view } = await me(
    world({ definition, prerequisite: { passed: 1, total: 4 } }),
  );
  assert.deepEqual(response.prerequisite, {
    courseId: BEFORE_ID,
    courseTitle: "Before course",
    courseSlug: "before",
    passed: 1,
    total: 4,
    needed: 2,
    days: 3,
    met: false,
    problem: null,
  });
  assert.equal(response.upNext, null);
  assert.equal(view(1).state, "locked");
  assert.equal(view(1).waitingFor, null);
});

void test("labs added to the course before Day 1 never lock out someone solving", async () => {
  const definition = sampleDefinition({
    prerequisite: samplePrerequisite({ courseId: BEFORE_ID }),
  });
  const { response, view } = await me(
    world({
      definition,
      prerequisite: { passed: 4, total: 6 },
      started: { [definition.phases[0]!.key]: addDays(TODAY, -3) },
      passes: { 1: { first: 3 } },
    }),
  );
  assert.equal(response.prerequisite?.met, true);
  assert.equal(view(1).state, "passed");
  assert.equal(response.upNext?.item.state, "open");
});

void test("Day 12 on the twelfth local day; 0 before a planned start", () => {
  const [first, second] = sampleDefinition().phases;
  const definition = sampleDefinition({
    phases: [
      { ...first!, toDay: 30 },
      { ...second!, fromDay: 31, toDay: 60 },
    ],
  });
  const row = (phase_key: string, started_on: string) => ({
    phase_key,
    started_on,
    created_at: NOW,
  });
  const count = (...rows: ReturnType<typeof row>[]) =>
    dayCount(definition, rows, TODAY);
  const twelfth = count(row("first", addDays(TODAY, -11)));
  assert.deepEqual([twelfth.dayNumber, twelfth.days], [12, 30]);
  const planned = count(row("first", addDays(TODAY, 3)));
  assert.deepEqual(
    [planned.status, planned.startsOn, planned.dayNumber],
    ["planned", addDays(TODAY, 3), 0],
  );
  const further = count(
    row("first", addDays(TODAY, -40)),
    row("second", TODAY),
  );
  assert.deepEqual([further.dayNumber, further.days], [31, 60]);
});

void test("a review day: hidden problems come without pattern, part or stage", async () => {
  const { response, id } = await me(
    world({
      started: { first: addDays(TODAY, -1) },
      passes: { 1: { first: 1 }, 3: { first: 1 } },
    }),
  );
  assert.equal(response.upNext?.item.assignmentId, id(4));
  assert.equal(response.upNext.dayKind, "review");
  assert.equal(response.upNext.item.hidden, true);
  assert.equal(response.upNext.item.pattern, null);
  assert.equal(response.upNext.partName, null);
  // The Part 2 left behind on Day 1 never held the path.
  assert.equal(response.dayPlan[0]!.done, true);
});

void test("Part 2s come after the path, and nothing is next when all is passed", async () => {
  const all = Object.fromEntries(
    [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => [n, { first: 1 }]),
  );
  const started = { first: addDays(TODAY, -9), second: addDays(TODAY, -5) };
  const left = await me(world({ started, passes: all }));
  assert.equal(left.response.upNext?.item.assignmentId, left.id(2));
  const done = await me(
    world({ started, passes: { ...all, 2: { first: 1 } } }),
  );
  assert.equal(done.response.upNext, null);
});

void test("a hidden problem on a learn day stays hidden until its first pass", async () => {
  const base = sampleDefinition();
  const definition = sampleDefinition({
    items: base.items.map((item, i) =>
      i === 2 ? { ...item, hidePattern: true } : item,
    ),
  });
  const before = await me(world({ definition }));
  assert.equal(before.view(3).pattern, null);
  assert.equal(before.view(3).hidden, true);
  const after = await me(world({ definition, passes: { 3: { first: 0 } } }));
  assert.equal(after.view(3).pattern?.key, "twins");
});

void test("a stage is built only when both parts pass", async () => {
  const one = await me(world({ passes: { 1: { first: 1 } } }));
  assert.equal(one.response.parts[0]!.stages[0]!.built, false);
  assert.equal(one.response.parts[0]!.state, "in_progress");
  const both = await me(
    world({ passes: { 1: { first: 1 }, 2: { first: 1 } } }),
  );
  assert.equal(both.response.parts[0]!.stages[0]!.built, true);
  assert.equal(both.response.parts[0]!.state, "working");
  assert.deepEqual(both.response.parts[0]!.patterns, [
    { key: "tally", name: "Tally board" },
  ]);
  assert.equal(both.response.parts[1]!.state, "locked");
});

void test("pending_check and needs_check", async () => {
  const { view } = await me(
    world({
      started: { first: addDays(TODAY, -2) },
      passes: {
        1: { first: 1 },
        2: { pending: true },
        3: { first: 1, server: false },
      },
    }),
  );
  assert.equal(view(1).state, "passed");
  assert.equal(view(2).state, "pending_check");
  assert.equal(view(3).state, "needs_check");
});

void test("revisit: the oldest last pass of a week-old problem, then done today", async () => {
  const oldest = await me(
    world({
      passes: {
        1: { first: 20, last: 8 },
        3: { first: 9 },
        2: { first: 3 },
      },
    }),
  );
  assert.equal(oldest.response.revisit?.assignmentId, oldest.id(3));
  assert.equal(oldest.response.revisit.doneToday, false);
  const again = await me(
    world({ passes: { 1: { first: 20, last: 0 }, 3: { first: 9 } } }),
  );
  assert.equal(again.response.revisit?.assignmentId, again.id(1));
  assert.equal(again.response.revisit.doneToday, true);
  const fresh = await me(world({ passes: { 1: { first: 6 } } }));
  assert.equal(fresh.response.revisit, null);
});

void test("the week is the learner's own seven days", async () => {
  const { response } = await me(
    world({ learned: { [TODAY]: { seconds: 2400, goalMet: false } } }),
  );
  assert.equal(response.week.days[0]!.date, "2026-12-21");
  assert.equal(response.week.days[3]!.learnedSeconds, 2400);
});

const finished = (overrides: Partial<World> = {}) =>
  world({
    started: { first: addDays(TODAY, -6) },
    passes: Object.fromEntries(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [n, { first: 2 }]),
    ),
    picks: { 4: { found: true }, 5: { found: true } },
    ...overrides,
  });

void test("nextPhase with a pattern missing lists the closest and the checks", async () => {
  const definition = sampleDefinition({
    phases: sampleDefinition().phases.map((phase) =>
      phase.unlock ? { ...phase, unlock: { minPatternsFound: 1 } } : phase,
    ),
  });
  const { response, id } = await me(finished({ definition }));
  assert.equal(response.nextPhase?.key, "second");
  assert.equal(response.nextPhase.canStart, false);
  assert.deepEqual(response.nextPhase.missing, ["patterns"]);
  assert.deepEqual(
    response.nextPhase.closest.map((p) => [p.patternKey, p.finds]),
    [
      ["tally", 1],
      ["twins", 1],
      ["frame", 0],
    ],
  );
  assert.deepEqual(
    response.nextPhase.checks.map((c) => [c.assignmentId, c.state]),
    [13, 14, 15].map((n) => [id(n), "open"]),
  );
  assert.equal(response.patterns.closestNext?.patternKey, "tally");
  const unfinished = await me(world({ started: { first: TODAY } }));
  assert.equal(unfinished.response.nextPhase, null);
});

void test("patterns found count the started phases; day 4 of 5 after committing", async () => {
  const found = finished({ picks: { 4: { found: true }, 7: { found: true } } });
  const before = setup(found);
  assert.deepEqual(await before.read.patternsFound(USER.id), {
    found: 1,
    total: 3,
    byPhase: [{ phaseKey: "first", found: 1, total: 3 }],
  });
  const after = setup({
    ...found,
    started: { first: addDays(TODAY, -6), second: TODAY },
  });
  assert.equal((await after.read.patternsFound(USER.id)).total, 4);
  const response = await after.read.me(USER, "sample-run");
  assert.deepEqual([response.dayNumber, response.days], [4, 5]);
  assert.equal(response.nextPhase, null);
  const context = await after.read.challengeContext(USER.id, after.id(10));
  assert.equal(context?.days, 5);
  assert.equal(context.plate.length, 5);
  assert.equal(context.partName, "Shelf");
});

void test("dayStatus: each phase dates its own days; done late is not on time", async () => {
  const { read } = setup(
    world({
      started: { first: addDays(TODAY, -9), second: addDays(TODAY, -1) },
      // Day 1 on its own date, Day 2 a week late.
      passes: {
        1: { first: 9 },
        3: { first: 9 },
        4: { first: 1 },
        5: { first: 1 },
        6: { first: 1 },
      },
      learned: { [addDays(TODAY, -9)]: { seconds: 4000, goalMet: true } },
    }),
  );
  const status = await read.dayStatus(USER.id, CHALLENGE_ID);
  assert.deepEqual(
    status.slice(0, 2).map((d) => [d.day, d.done, d.onTime, d.goalMet]),
    [
      [1, true, true, true],
      [2, true, false, false],
    ],
  );
  assert.deepEqual(
    status.slice(3).map((d) => d.date),
    [addDays(TODAY, -1), TODAY],
  );
});

void test("completions name the challenge and the phase", async () => {
  const { read } = setup(world({ completed: ["first"] }));
  assert.deepEqual(await read.completions(USER.id), [
    {
      challengeId: CHALLENGE_ID,
      challengeTitle: "Sample run",
      phaseKey: "first",
      phaseTitle: "First days",
      completedAt: at(1).toISOString(),
    },
  ]);
});

/* ------------------------------------------------------ drafts, header */

void test("a draft: 404 or null for learners, readable by staff", async () => {
  const { read, id } = setup(world({ status: "draft" }));
  const missing = { statusCode: 404, code: "CHALLENGE_NOT_FOUND" };
  await assert.rejects(read.overview("sample-run"), missing);
  await assert.rejects(read.me(USER, "sample-run"), missing);
  await assert.rejects(read.patterns(USER, "sample-run"), missing);
  for (const actor of [USER, STAFF])
    assert.deepEqual(await read.courseChallenge(actor, COURSE_ID), {
      challenge: null,
    });
  assert.deepEqual(await read.assignmentChallenge(USER, id(1)), {
    challenge: null,
  });
  assert.equal(await read.challengeContext(USER.id, id(1)), null);
  assert.equal((await read.me(STAFF, "sample-run")).title, "Sample run");
  assert.ok((await read.assignmentChallenge(STAFF, id(1))).challenge);
});

void test("the public overview, and the header over a passed hidden problem", async () => {
  const { read, id } = setup(
    finished({ passes: { 1: { first: 2 }, 4: { first: 2 } } }),
  );
  const overview = exact(
    challengeOverviewResponseSchema,
    await read.overview("sample-run"),
  );
  assert.equal(overview.patterns.length, 4);
  const header = exact(
    assignmentChallengeResponseSchema,
    await read.assignmentChallenge(USER, id(4)),
  ).challenge!;
  assert.deepEqual(header.revealedPattern, {
    key: "tally",
    name: "Tally board",
    whenToUse: "When to reach for it.",
  });
  assert.equal(header.pickWasRight, true);
  assert.deepEqual(header.pick, { key: "tally", name: "Tally board" });
  assert.equal(header.dayKind, "review");
  const partOne = (await read.assignmentChallenge(USER, id(1))).challenge!;
  assert.equal(partOne.projectName, "Tiny shop");
  assert.equal(partOne.parts[0]!.job, "Counts sales.");
  assert.deepEqual(partOne.partTwo, {
    assignmentId: id(2),
    open: true,
    passed: false,
  });
  assert.deepEqual(
    partOne.parts.map((p) => [p.name, p.current]),
    [["Counter", true]],
  );
});

void test("an answer opened after the pass is not one opened first", async () => {
  const { read, id } = setup(
    finished({
      passes: {
        1: { first: 2, solutionViewed: true },
        4: { solutionViewed: true },
      },
    }),
  );
  const opened = async (lab: number) =>
    (await read.assignmentChallenge(USER, id(lab))).challenge!.solutionViewed;
  assert.equal(await opened(1), false);
  assert.equal(await opened(4), true);
});

/** The same answer from a newer server: one field more in every object. */
const newer = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(newer)
    : value && typeof value === "object"
      ? {
          ...Object.fromEntries(
            Object.entries(value).map(([key, child]) => [key, newer(child)]),
          ),
          addedLater: { quiz: true },
        }
      : value;

void test("a page left open reads an answer with new fields", async () => {
  const { read, id } = setup(finished());
  const mine = await read.me(USER, "sample-run");
  assert.deepEqual(challengeMeResponseSchema.parse(newer(mine)), mine);
  const link = await read.assignmentChallenge(USER, id(4));
  assert.ok(link.challenge);
  assert.deepEqual(assignmentChallengeResponseSchema.parse(newer(link)), link);
});

/* ------------------------------------------------------------ the leak */

/**
 * Every place holding the problem's id or title, checked with the objects
 * around it up to the nearest list (and short of another problem's object).
 */
function ties(
  response: unknown,
  problem: { id: string; title: string },
  secrets: string[],
) {
  const named = (value: unknown) =>
    secrets.some((s) => JSON.stringify(value).includes(JSON.stringify(s)));
  const found: string[] = [];
  const walk = (node: unknown, around: object[], path: string) => {
    if (Array.isArray(node)) {
      node.forEach((child, i) => walk(child, [], `${path}[${i}]`));
      return;
    }
    if (!node || typeof node !== "object") return;
    const values = Object.values(node);
    if (values.includes(problem.id) || values.includes(problem.title)) {
      if (named(node)) found.push(path);
      let child: object = node;
      for (const parent of around.toReversed()) {
        if ("assignmentId" in parent) break;
        const own = Object.values(parent).filter(
          (value) => value !== child && !Array.isArray(value),
        );
        if (named(own)) found.push(`${path} (beside)`);
        child = parent;
      }
    }
    for (const [key, value] of Object.entries(node))
      walk(value, path === "$" ? [] : [...around, node], `${path}.${key}`);
  };
  walk(response, [], "$");
  return found;
}

void test("the leak walk does see a tie", () => {
  const problem = { id: "x", title: "T" };
  assert.ok(
    ties({ a: [{ item: { id: "x" }, p: "tally" }] }, problem, ["tally"]).length,
  );
});

void test("no response ties an unpassed hidden problem to its pattern", async () => {
  const base = sampleDefinition();
  // A hidden problem inside a project part, and one on a learn day.
  const definition = sampleDefinition({
    items: base.items.map((item, i) =>
      i === 5
        ? { ...item, partKey: "counter", stage: 2 }
        : i === 2
          ? { ...item, hidePattern: true }
          : item,
    ),
  });
  const passedDay1 = { 1: { first: 9 }, 2: { first: 9 }, 3: { first: 9 } };
  const worlds: World[] = [
    world({ definition }),
    // Picked rightly and still being checked: still a secret.
    world({
      definition,
      started: { first: addDays(TODAY, -3) },
      passes: { ...passedDay1, 3: { pending: true }, 4: { pending: true } },
      picks: { 4: { found: false } },
      learned: { [TODAY]: { seconds: 100, goalMet: false } },
    }),
    // Some hidden problems passed and found; the others still secret.
    finished({
      definition,
      passes: { ...passedDay1, 4: { first: 9 }, 5: { first: 9 } },
    }),
    finished({
      definition,
      started: { first: addDays(TODAY, -9), second: addDays(TODAY, -2) },
      passes: { ...passedDay1, 10: { first: 9 } },
      completed: ["first"],
    }),
  ];
  let checked = 0;
  for (const w of worlds) {
    const { read, items } = setup(w);
    const secret = items
      .map((item, i) => ({ item, lab: i + 1 }))
      .filter(
        ({ item, lab }) =>
          item.hide_pattern && w.passes[lab]?.first === undefined,
      );
    const shared = [
      exact(challengeMeResponseSchema, await read.me(USER, "sample-run")),
      exact(
        challengePatternsResponseSchema,
        await read.patterns(USER, "sample-run"),
      ),
      exact(
        courseChallengeResponseSchema,
        await read.courseChallenge(USER, COURSE_ID),
      ),
      exact(myChallengesResponseSchema, await read.myChallenges(USER)),
      exact(challengeOverviewResponseSchema, await read.overview("sample-run")),
      await read.dayStatus(USER.id, CHALLENGE_ID),
      await read.patternsFound(USER.id),
      await read.completions(USER.id),
    ];
    for (const { item } of secret) {
      const pattern = definition.patterns.find(
        (p) => p.key === item.pattern_key,
      )!;
      const problem = { id: item.assignment_id, title: item.title };
      const header = exact(
        assignmentChallengeResponseSchema,
        await read.assignmentChallenge(USER, item.assignment_id),
      );
      assert.equal(header.challenge!.item.pattern, null);
      assert.equal(header.challenge!.revealedPattern, null);
      assert.equal(header.challenge!.pickWasRight, null);
      // The learner's own pick, right or not, and nothing said about it.
      header.challenge!.pick = null;
      const context = await read.challengeContext(USER.id, item.assignment_id);
      assert.equal(context!.patternName, null);
      for (const response of [...shared, header, context])
        assert.deepEqual(
          ties(response, problem, [pattern.key, pattern.name]),
          [],
          `${item.title} is tied to ${pattern.key}`,
        );
      checked += 1;
    }
  }
  assert.ok(checked > 20);
});

void test("labs nobody can open are not needed for a stage or a day", async () => {
  const passes = { 1: { first: 1 } };
  const stage = await me(world({ passes, unpublished: [2] }));
  assert.equal(stage.response.parts[0]!.stages[0]!.built, true);
  assert.equal(stage.response.parts[0]!.state, "working");
  const day = await me(
    world({ passes, unpublished: [3], started: { first: TODAY } }),
  );
  assert.equal(day.response.dayPlan[0]!.done, true);
  const empty = await me(world({ unpublished: [1, 2] }));
  assert.equal(empty.response.parts[0]!.stages[0]!.built, false);
});

void test("a Part 2 names its pattern only once its Part 1 or it is passed", async () => {
  const base = sampleDefinition();
  for (const hidePattern of [true, false]) {
    const definition = sampleDefinition({
      items: base.items.map((item, i) =>
        i === 4
          ? {
              ...item,
              patternKey: "tally",
              hidePattern,
              partOneAssignmentId: base.items[3]!.assignmentId,
            }
          : item,
      ),
    });
    const before = await me(world({ definition }));
    assert.equal(before.view(5).pattern, null);
    assert.equal(before.view(5).hidden, true);
    const listed = await before.read.patterns(USER, "sample-run");
    assert.ok(
      !JSON.stringify(listed).includes(before.id(5)),
      "not offered under its pattern",
    );
    const after = await me(world({ definition, passes: { 4: { first: 1 } } }));
    assert.equal(after.view(5).pattern?.key, "tally");
    const header = await after.read.assignmentChallenge(USER, after.id(5));
    assert.equal(header.challenge!.revealedPattern?.key, "tally");
    assert.equal(header.challenge!.pickWasRight, null);
    const itself = await me(world({ definition, passes: { 5: { first: 1 } } }));
    assert.equal(itself.view(5).pattern?.key, "tally");
  }
});

void test("an item carries its one line; none, or a pattern check, gives null", async () => {
  const base = sampleDefinition();
  const definition = sampleDefinition({
    items: base.items.map((item, i) =>
      i === 0 ? { ...item, line: "Count each visitor once." } : item,
    ),
  });
  const { view, read, id } = await me(world({ definition }));
  assert.equal(view(1).line, "Count each visitor once.");
  assert.equal(view(2).line, null);
  const check = await read.assignmentChallenge(USER, id(13));
  assert.equal(check.challenge!.item.line, null);
});

void test("a lab nobody can open never makes a day late", async () => {
  const { read } = setup(
    world({
      passes: { 1: { first: 0 } },
      unpublished: [3],
      started: { first: TODAY },
    }),
  );
  const [first] = await read.dayStatus(USER.id, CHALLENGE_ID);
  assert.deepEqual([first!.done, first!.onTime], [true, true]);
});

void test("a stage or a lab nobody can open does not hold the part or the next phase", async () => {
  const base = sampleDefinition();
  const staged = sampleDefinition({
    items: base.items.map((item, i) =>
      i === 1 ? { ...item, stage: 2 } : item,
    ),
  });
  const part = await me(
    world({
      definition: staged,
      passes: { 1: { first: 1 } },
      unpublished: [2],
    }),
  );
  assert.deepEqual(
    part.response.parts[0]!.stages.map((stage) => stage.built),
    [true, false],
  );
  assert.equal(part.response.parts[0]!.state, "working");

  const open = finished({ unpublished: [9] });
  delete open.passes[9];
  const phase = await me(open);
  assert.equal(phase.response.nextPhase?.key, "second");
});
