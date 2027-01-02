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
} from "kysely";
import { createChallengeStaffService } from "./challenge-staff.service.ts";
import {
  sampleDefinition,
  sampleFacts,
  samplePrerequisite,
} from "./challenge.sample.ts";

const def = sampleDefinition();
const facts = sampleFacts(def);
const COURSE = facts.courseId;
/** The same challenge with a course before Day 1. */
const withBefore = sampleDefinition({ prerequisite: samplePrerequisite() });
const BEFORE = withBefore.prerequisite!.courseId;
const before = sampleFacts(withBefore).prerequisite!;
const staff = { id: "staff", roles: ["instructor"] };
const learner = { id: "learner", roles: ["student"] };

type Row = Record<string, unknown>;

/**
 * The course's labs and the challenge table in memory, behind the real
 * repository queries. Every query is kept so a test can see what was written.
 */
function setup() {
  const challenges: Row[] = [];
  const queries: CompiledQuery[] = [];
  const state = {
    labs: [...facts.assignments].map(([id, lab]) => ({
      assignment_id: id,
      lesson_id: lab.lessonId,
      pinned_version_id: "version",
      title: lab.title,
      kind: lab.kind,
      statement: "Solve it.",
      entry: { file: lab.entryFile, name: lab.entryName },
      tests: {
        format: "cases",
        cases: [{ id: "a", generate: lab.hasGeneratedCases || undefined }],
      },
      hints: [],
      editorial: "",
    })),
    taken: [] as string[],
    startedPhases: [] as string[],
    pickedPatterns: [] as string[],
    before: { creator_id: staff.id, status: "published" },
    beforeLabs: [...before.labs].map(([id, lab]) => ({
      assignment_id: id,
      lesson_id: lab.lessonId,
      pinned_version_id: "version",
      title: lab.title,
      kind: "function",
      tests: { format: "cases", cases: [{ id: "a" }] },
    })),
    /** What somebody else does while the file is being checked, once. */
    meanwhile: undefined as (() => void) | undefined,
    clash: undefined as
      { on: string; constraint: string; detail?: string } | undefined,
  };

  function answer({ sql, parameters }: CompiledQuery): Row[] {
    if (sql.includes('from "coding_assignments" as "a"')) {
      state.meanwhile?.();
      state.meanwhile = undefined;
    }
    if (state.clash && sql.startsWith(`insert into "${state.clash.on}"`))
      throw Object.assign(new Error("duplicate"), {
        code: "23505",
        ...state.clash,
      });
    if (sql.startsWith('insert into "coding_challenges"')) {
      const inserted = rowsOf({ sql, parameters })[0]!;
      const stored = challenges.find(
        (row) => row.course_id === inserted.course_id,
      );
      const values = {
        slug: inserted.slug,
        definition: JSON.parse(inserted.definition as string) as unknown,
        updated_at: inserted.updated_at,
      };
      if (stored) return [Object.assign(stored, values)];
      challenges.push({ ...inserted, ...values, status: "draft" });
      return [challenges.at(-1)!];
    }
    if (sql.startsWith('update "coding_challenges"')) {
      const [status, published_at, updated_at, id, onlyIf] = parameters;
      const stored = challenges.find((row) => row.id === id)!;
      if (onlyIf && +(onlyIf as Date) !== +(stored.updated_at as Date))
        return [];
      Object.assign(stored, { status, published_at, updated_at });
      return [{ id }];
    }
    if (sql.includes("->>'courseId'"))
      return challenges.filter(
        (row) =>
          row.status === "published" &&
          (row.course_id === parameters[2] ||
            (row.definition as typeof withBefore).prerequisite?.courseId ===
              parameters[1]),
      );
    if (sql.includes('from "coding_challenges"')) {
      const column = sql.includes('"slug" = $1') ? "slug" : "course_id";
      // Copies, as a database gives them.
      return challenges
        .filter((row) => row[column] === parameters[0])
        .map((row) => ({ ...row }));
    }
    if (sql.includes('from "coding_challenge_enrolments"'))
      return state.startedPhases.map((phase_key) => ({ phase_key }));
    if (sql.includes('from "coding_challenge_picks"'))
      return state.pickedPatterns.map((right_key) => ({ right_key }));
    if (sql.includes('from "coding_challenge_items" as "i"'))
      return state.taken.map((assignment_id) => ({ assignment_id }));
    if (sql.includes('from "coding_assignments" as "a"'))
      return parameters.includes(BEFORE) ? state.beforeLabs : state.labs;
    return []; // permission lookups: this actor holds none
  }

  const rolledBack = { times: 0 };
  class MemoryDriver extends DummyDriver {
    override async rollbackTransaction() {
      rolledBack.times += 1;
    }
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
  const service = createChallengeStaffService({
    database,
    courseService: {
      findCourseById: async (id: string) =>
        id === COURSE
          ? ({ id, creator_id: staff.id, deleted_at: null } as never)
          : id === BEFORE
            ? ({ id, deleted_at: null, ...state.before } as never)
            : undefined,
      getCourseContent: async (course: { id: string }) =>
        ({
          lessons:
            course.id === BEFORE
              ? [...before.lessons].map(([id, { title, published }]) => ({
                  id,
                  title,
                  is_published: published,
                }))
              : [...facts.lessons].map(([id, lesson]) => ({ id, ...lesson })),
        }) as never,
    },
  });
  const writes = () =>
    queries.filter((query) => /^(insert|update|delete)/.test(query.sql));
  return { service, state, challenges, queries, writes, rolledBack };
}

/** The rows an insert sent, as objects. */
function rowsOf({
  sql,
  parameters,
}: Pick<CompiledQuery, "sql" | "parameters">): Row[] {
  const columns = /\(([^)]*)\) values/
    .exec(sql)![1]!
    .split(", ")
    .map((column) => column.replaceAll('"', ""));
  const count = sql.split(" on conflict")[0]!.split("), (").length;
  return Array.from({ length: count }, (_, row) =>
    Object.fromEntries(
      columns.map((column, i) => [
        column,
        parameters[row * columns.length + i],
      ]),
    ),
  );
}

const itemInsert = (queries: CompiledQuery[]) =>
  rowsOf(
    queries.findLast((query) =>
      query.sql.startsWith('insert into "coding_challenge_items"'),
    )!,
  );

void test("a file that does not fit the schema saves nothing and says where", async () => {
  const { service, writes } = setup();
  const { title, ...untitled } = def;
  const result = await service.importChallenge(staff, COURSE, untitled);
  assert.equal(result.saved, false);
  assert.deepEqual(result.report.errors, [
    { path: "/title", message: "This is missing." },
  ]);
  const many = await service.importChallenge(staff, COURSE, {
    ...def,
    items: Array.from({ length: 200 }, () => ({})),
  });
  assert.equal(many.report.errors.length, 100);
  assert.deepEqual(writes(), []);
});

void test("a file with errors from the check saves nothing", async () => {
  const { service, state, writes } = setup();
  state.labs = state.labs.slice(1);
  const result = await service.importChallenge(staff, COURSE, def);
  assert.equal(result.saved, false);
  assert.ok(
    result.report.errors.some((e) => e.path === "/items/0/assignmentId"),
  );
  assert.deepEqual(writes(), []);
});

void test("a good file saves, downloads unchanged, and fills missing choices in the item rows only", async () => {
  const { service, queries } = setup();
  const result = await service.importChallenge(staff, COURSE, def);
  assert.deepEqual(result.report.errors, []);
  assert.equal(result.saved, true);

  const stored = await service.getChallenge(staff, COURSE);
  assert.equal(stored.slug, def.slug);
  assert.equal(stored.status, "draft");
  assert.equal(stored.publishedAt, null);
  assert.deepEqual(stored.definition, def);
  assert.ok(stored.definition!.items.every((item) => !item.pickOptions));

  const rows = itemInsert(queries);
  assert.equal(rows.length, def.items.length + def.patternChecks.length);
  for (const row of rows) {
    const options = JSON.parse(row.pick_options as string) as string[];
    if (row.hide_pattern)
      assert.ok(
        options.length >= 3 && options.includes(row.pattern_key as string),
      );
    else assert.deepEqual(options, []);
  }
  assert.deepEqual(
    [rows[0]!.phase_key, rows[0]!.day, rows[0]!.is_check],
    ["first", 1, false],
  );
  assert.deepEqual(
    [rows.at(-1)!.phase_key, rows.at(-1)!.day, rows.at(-1)!.is_check],
    ["first", null, true],
  );
});

void test("a course with no challenge answers with nulls, and cannot be published", async () => {
  const { service } = setup();
  assert.deepEqual(await service.getChallenge(staff, COURSE), {
    slug: null,
    status: null,
    publishedAt: null,
    updatedAt: null,
    definition: null,
  });
  await assert.rejects(service.publishChallenge(staff, COURSE), {
    code: "CHALLENGE_NOT_FOUND",
  });
});

void test("a re-import writes the challenge and its items, never a learner table", async () => {
  const { service, challenges, queries, writes } = setup();
  await service.importChallenge(staff, COURSE, def);
  await service.publishChallenge(staff, COURSE);
  const changed = structuredClone(def);
  Object.assign(changed.items[3]!, {
    patternKey: "twins",
    hidePattern: false,
  });
  const result = await service.importChallenge(staff, COURSE, changed);
  assert.equal(result.saved, true);
  assert.equal(challenges.length, 1);
  assert.equal(challenges[0]!.status, "published");
  for (const { sql } of writes())
    assert.match(
      sql,
      /^(insert into|update|delete from) "coding_challenge(s|_items)" /,
    );
  for (const { sql } of queries)
    // The two learner facts an import reads: which phases have been started,
    // and which patterns have been picked right.
    if (!/^select distinct "(e"."phase_key|p"."right_key)"/.test(sql))
      assert.doesNotMatch(
        sql,
        /coding_challenge_(enrolments|completions|mock_starts|solves|picks)/,
      );
});

void test("whoever cannot manage the course's coding is refused", async () => {
  const { service, writes } = setup();
  for (const call of [
    () => service.getChallenge(learner, COURSE),
    () => service.importChallenge(learner, COURSE, def),
    () => service.publishChallenge(learner, COURSE),
    () => service.unpublishChallenge(learner, COURSE),
  ])
    await assert.rejects(call(), { statusCode: 403, code: "FORBIDDEN" });
  assert.deepEqual(writes(), []);
});

void test("a slug another course uses is a report error, also when two save at once", async () => {
  const taken = setup();
  taken.challenges.push({ course_id: "other", slug: def.slug });
  const result = await taken.service.importChallenge(staff, COURSE, def);
  assert.equal(result.saved, false);
  assert.deepEqual(
    result.report.errors.map((e) => e.path),
    ["/slug"],
  );
  assert.deepEqual(taken.writes(), []);

  const race = setup();
  race.state.clash = {
    on: "coding_challenges",
    constraint: "coding_challenges_slug_key",
  };
  const late = await race.service.importChallenge(staff, COURSE, def);
  assert.equal(late.saved, false);
  assert.deepEqual(
    late.report.errors.map((e) => e.path),
    ["/slug"],
  );
});

void test("a lab of another course's challenge is a report error, also when two save at once", async () => {
  const taken = setup();
  taken.state.taken = [def.items[2]!.assignmentId];
  const result = await taken.service.importChallenge(staff, COURSE, def);
  assert.equal(result.saved, false);
  assert.deepEqual(
    result.report.errors.map((e) => e.path),
    ["/items/2/assignmentId"],
  );
  assert.deepEqual(taken.writes(), []);

  const race = setup();
  race.state.clash = {
    on: "coding_challenge_items",
    constraint: "coding_challenge_items_pkey",
    detail: `Key (assignment_id)=(${def.patternChecks[1]!.assignmentId}) already exists.`,
  };
  const late = await race.service.importChallenge(staff, COURSE, def);
  assert.equal(late.saved, false);
  assert.deepEqual(
    late.report.errors.map((e) => e.path),
    ["/patternChecks/1/assignmentId"],
  );
});

void test("publish refuses when a lab of the file was deleted since, and unpublish always works", async () => {
  const { service, state } = setup();
  await service.importChallenge(staff, COURSE, def);
  const [first, ...rest] = state.labs;
  state.labs = rest;
  const refused = await service.publishChallenge(staff, COURSE);
  assert.equal(refused.saved, false);
  assert.ok(
    refused.report.errors.some((e) => e.path === "/items/0/assignmentId"),
  );
  assert.equal((await service.getChallenge(staff, COURSE)).status, "draft");

  state.labs = [first!, ...rest];
  assert.equal((await service.publishChallenge(staff, COURSE)).saved, true);
  const live = await service.getChallenge(staff, COURSE);
  assert.equal(live.status, "published");
  assert.ok(live.publishedAt);

  state.labs = [];
  const hidden = await service.unpublishChallenge(staff, COURSE);
  assert.equal(hidden.status, "draft");
  assert.equal(hidden.publishedAt, null);
});

void test("a phase learners have started cannot be renamed or removed", async () => {
  const { service, state, writes } = setup();
  state.startedPhases = ["first"];
  const renamed = structuredClone(def);
  renamed.phases[0]!.key = "opening";
  for (const pattern of renamed.patterns)
    if (pattern.phaseKey === "first") pattern.phaseKey = "opening";
  for (const check of renamed.patternChecks) check.phaseKey = "opening";
  const result = await service.importChallenge(staff, COURSE, renamed);
  assert.equal(result.saved, false);
  assert.deepEqual(
    result.report.errors.map((e) => e.path),
    ["/phases"],
  );
  assert.match(result.report.errors[0]!.message, /"first"/);
  assert.deepEqual(writes(), []);
  assert.equal((await service.importChallenge(staff, COURSE, def)).saved, true);
});

void test("a pattern learners have picked right cannot be renamed or removed", async () => {
  const { service, state, writes } = setup();
  state.pickedPatterns = ["tally"];
  const renamed = JSON.parse(
    JSON.stringify(def).replaceAll('"tally"', '"score"'),
  ) as typeof def;
  const result = await service.importChallenge(staff, COURSE, renamed);
  assert.equal(result.saved, false);
  assert.deepEqual(
    result.report.errors.map((e) => e.path),
    ["/patterns"],
  );
  assert.match(result.report.errors[0]!.message, /"tally"/);
  assert.deepEqual(writes(), []);

  const retitled = structuredClone(def);
  retitled.patterns[0]!.name = "Score board";
  assert.equal(
    (await service.importChallenge(staff, COURSE, retitled)).saved,
    true,
  );
});

void test("a new file for a published challenge is checked as strictly as publishing", async () => {
  const { service, state, challenges } = setup();
  state.before.status = "draft";
  const asDraft = await service.importChallenge(staff, COURSE, withBefore);
  assert.equal(asDraft.saved, true, JSON.stringify(asDraft.report.errors));

  state.before.status = "published";
  assert.equal((await service.publishChallenge(staff, COURSE)).saved, true);
  state.before.status = "draft";
  const live = challenges[0]!.definition;
  const refused = await service.importChallenge(staff, COURSE, {
    ...withBefore,
    title: "Another title",
  });
  assert.equal(refused.saved, false);
  assert.match(refused.report.errors[0]!.message, /not published/);
  assert.equal(challenges[0]!.definition, live);
});

void test("a first course the person does not manage reads as one that does not exist", async () => {
  const { service, state } = setup();
  assert.equal(
    (await service.importChallenge(staff, COURSE, withBefore)).saved,
    true,
  );
  state.before.creator_id = "somebody else";
  const theirs = await service.importChallenge(staff, COURSE, withBefore);
  const publishing = await service.publishChallenge(staff, COURSE);
  const gone = structuredClone(withBefore);
  gone.prerequisite!.courseId = "30000000-0000-4000-8000-000000000009";
  const missing = await service.importChallenge(staff, COURSE, gone);
  assert.equal(missing.saved, false);
  assert.match(missing.report.errors[0]!.message, /does not exist/);
  assert.deepEqual(theirs, missing);
  assert.deepEqual(publishing, missing);
});

void test("a challenge that starts with another challenge's course is not published", async () => {
  const { service, challenges } = setup();
  await service.importChallenge(staff, COURSE, withBefore);
  challenges.push({
    id: "other",
    course_id: BEFORE,
    status: "published",
    definition: def,
  });
  const chained = await service.publishChallenge(staff, COURSE);
  assert.equal(chained.saved, false);
  assert.equal(chained.report.errors[0]!.path, "/prerequisite/courseId");
  // The other way round: a published one starts with this course.
  challenges.length = 0;
  await service.importChallenge(staff, COURSE, def);
  challenges.push({
    id: "other",
    course_id: BEFORE,
    status: "published",
    definition: { ...withBefore, prerequisite: { courseId: COURSE } },
  });
  const started = await service.publishChallenge(staff, COURSE);
  assert.equal(started.saved, false);
  assert.match(started.report.errors[0]!.message, /starts with this course/);
  challenges[1]!.status = "draft";
  assert.equal((await service.publishChallenge(staff, COURSE)).saved, true);
});

void test("the pattern warning reads test names and the files learners see, not the answer", async () => {
  const named = "// keep a tally board";
  const warned = async (change: Record<string, unknown>) => {
    const { service, state } = setup();
    Object.assign(state.labs[3]!, change); // the first hidden problem
    const { report } = await service.importChallenge(staff, COURSE, def);
    return report.warnings.some((w) => w.path === "/items/3");
  };
  assert.equal(await warned({}), false);
  assert.equal(
    await warned({
      tests: { format: "cases", cases: [{ id: "a", name: named }] },
    }),
    true,
  );
  const file = { path: "index.js", content: named };
  assert.equal(await warned({ starter_files: [file] }), true);
  assert.equal(
    await warned({ starter_files: [{ ...file, hidden: true }] }),
    true,
    "a support file",
  );
  assert.equal(
    await warned({
      starter_files: [{ path: "tally-board.js", content: "" }],
    }),
    true,
    "a file's name",
  );
  assert.equal(await warned({ solution_files: [file] }), false);
});

void test("a file checked as a draft is not saved over a challenge published meanwhile", async () => {
  const { service, state, challenges, queries, rolledBack } = setup();
  await service.importChallenge(staff, COURSE, def);
  const before = queries.length;
  state.meanwhile = () =>
    Object.assign(challenges[0]!, { status: "published" });
  await assert.rejects(service.importChallenge(staff, COURSE, def), {
    statusCode: 409,
    code: "CHALLENGE_CHANGED",
  });
  assert.equal(rolledBack.times, 1);
  assert.ok(
    !queries
      .slice(before)
      .some(({ sql }) => sql.includes('into "coding_challenge_items"')),
  );
});

void test("a file imported while the stored one is checked is not published", async () => {
  const { service, state, challenges } = setup();
  await service.importChallenge(staff, COURSE, def);
  state.meanwhile = () =>
    Object.assign(challenges[0]!, { updated_at: new Date(0) });
  await assert.rejects(service.publishChallenge(staff, COURSE), {
    statusCode: 409,
    code: "CHALLENGE_CHANGED",
  });
  assert.equal(challenges[0]!.status, "draft");
  assert.equal(
    (await service.publishChallenge(staff, COURSE)).saved,
    true,
    "the next try publishes the new file",
  );
});
