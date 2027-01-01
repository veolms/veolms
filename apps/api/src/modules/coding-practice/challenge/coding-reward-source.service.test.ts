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
import { createChallengeSolves } from "./challenge-solves.service.ts";
import { sampleDefinition } from "./challenge.sample.ts";
import { createCodingRewardSource } from "./coding-reward-source.service.ts";

void test("the ranking reads facts, never a point amount", async () => {
  const queries: CompiledQuery[] = [];
  const database = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
      createDriver: () =>
        Object.assign(new DummyDriver(), {
          acquireConnection: async () => ({
            executeQuery: async <R>(query: CompiledQuery) => {
              queries.push(query);
              const row = {
                user_id: "u",
                assignment_id: "a",
                challenge_id: "c",
                submission_id: "s",
                difficulty: "hard",
                problem_type: "interview",
                optimised: true,
                zero_reason: null,
                earned_at: new Date("2027-01-04T06:00:00.123Z"),
                created_at: new Date("2027-01-04T06:00:01Z"),
                updatedAt: "2027-01-04T06:00:01.000456Z",
              };
              return { rows: [row] as R[] } satisfies QueryResult<R>;
            },
            streamQuery: () => {
              throw new Error("Not used.");
            },
          }),
        }),
    },
  });

  const rows = await createCodingRewardSource({ database }).listFirstPasses({
    since: new Date("2027-01-01T00:00:00Z"),
    cursor: { updatedAt: "2027-01-02T00:00:00.000001Z", submissionId: "r" },
    limit: 50,
  });

  assert.deepEqual(rows, [
    {
      userId: "u",
      assignmentId: "a",
      submissionId: "s",
      receivedAt: "2027-01-04T06:00:00.123Z",
      updatedAt: "2027-01-04T06:00:01.000456Z",
      difficulty: "hard",
      type: "interview",
      optimised: true,
      zeroReason: null,
    },
  ]);
  assert.ok(queries[0]!.parameters.includes("2027-01-02T00:00:00.000001Z"));
  assert.ok(queries[0]!.parameters.includes(50));
  // There is no amount to read: the table holds facts.
  assert.doesNotMatch(queries[0]!.sql, /worth|day_limit|points/);
});

void test("only a pass our server ran is listed, dated by when it was received", async () => {
  const def = sampleDefinition();
  const lab = def.items[3]!.assignmentId;
  const item = {
    assignment_id: lab,
    phase_key: "first",
    is_check: false,
    day: 2,
    position: 1,
    problem_type: "core",
    part_one_assignment_id: null,
    difficulty: "medium",
    kind: "function",
    has_tests: true,
    version_id: "version",
    deleted: false,
    lesson_published: true,
  };
  const receivedAt = new Date("2027-01-04T06:00:00Z");
  let serverRerun = false;
  const noted: Record<string, unknown>[] = [];

  function answer({ sql, parameters }: CompiledQuery): unknown[] {
    if (sql.startsWith('insert into "coding_challenge_solves"')) {
      const columns = sql.slice(sql.indexOf("(") + 1, sql.indexOf(")"));
      noted.push(
        Object.fromEntries(
          columns
            .split(", ")
            .map((name, i) => [name.replaceAll('"', ""), parameters[i]]),
        ),
      );
      return [{ user_id: "u" }];
    }
    if (sql.includes('from "coding_challenge_solves"'))
      return noted.map((row) => ({ ...row, updatedAt: "later" }));
    if (sql.includes('from "coding_submissions"'))
      return [
        {
          user_id: "u",
          assignment_id: lab,
          status: "checked",
          passed: true,
          server_rerun: serverRerun,
          received_at: receivedAt,
          // Checked and stored later: not when the learner passed.
          created_at: new Date("2027-01-04T07:00:00Z"),
        },
      ];
    if (sql.includes('inner join "coding_challenges" as "c"'))
      return [{ ...item, id: "c", status: "published", definition: def }];
    if (sql.includes('from "coding_challenge_enrolments"'))
      return [
        {
          phase_key: "first",
          started_on: "2027-01-04",
          created_at: new Date("2027-01-04T00:00:00Z"),
        },
      ];
    if (sql.includes('inner join "coding_assignments" as "a"')) return [item];
    return [];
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
  const solves = createChallengeSolves();
  const source = createCodingRewardSource({ database });
  const list = () => source.listFirstPasses({ since: new Date(0), limit: 10 });
  const settle = () =>
    solves.onPass(database as unknown as Transaction<Database>, {
      submissionId: "s",
    });

  await settle();
  assert.deepEqual(await list(), [], "the browser's word is never listed");
  serverRerun = true;
  await settle();
  assert.deepEqual(
    (await list()).map((row) => row.receivedAt),
    [receivedAt.toISOString()],
  );
});
