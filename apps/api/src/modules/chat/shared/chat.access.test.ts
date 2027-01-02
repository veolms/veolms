/**
 * A learner who loses a course (refund, removal, expiry) is out of its chat
 * on the very next request: the grant is read every time, while the other
 * chat caches stay on. The real access rules, chat views and caches run; only
 * the database is a stand-in that answers from the values below.
 */
import assert from "node:assert/strict";
import { beforeEach, it } from "node:test";

import { cacheTags, clearAllCaches, invalidateCache } from "@veolms/api-core";
import type { Database } from "@veolms/database";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
} from "kysely";

import { createChatAccess } from "./chat.access.ts";
import {
  createChatRepository,
  type ChatRepository,
} from "./chat.repository.ts";
import { createRoomViews } from "./chat.room-views.ts";

const LEARNER = "11111111-1111-4111-8111-111111111111";
const COURSE = "22222222-2222-4222-8222-222222222222";
const ROOM = "33333333-3333-4333-8333-333333333333";

let grant: { status: string; valid_until: Date | null } | null;
let courseStatus: string;

function rowsFor({ sql }: CompiledQuery): unknown[] {
  if (sql.includes('from "access_grants"')) {
    return grant ? [{ user_id: LEARNER, course_id: COURSE, ...grant }] : [];
  }
  if (sql.includes('from "courses" as "c"')) {
    return [
      {
        id: COURSE,
        title: "Paid course",
        creator_id: null,
        status: courseStatus,
        deleted_at: null,
        access_type: null,
        pricing_type: "paid",
      },
    ];
  }
  // No roles, and no courses of their own.
  return [];
}

class StandInDriver extends DummyDriver {
  override async acquireConnection() {
    return {
      executeQuery: async <R>(query: CompiledQuery) => ({
        rows: rowsFor(query) as R[],
      }),
      streamQuery: async function* () {
        throw new Error("not used");
      },
    };
  }
}

const database = new Kysely<Database>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new StandInDriver(),
    createIntrospector: (db) => new PostgresIntrospector(db),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
});

const repository = {
  ...createChatRepository(),
  findRoom: async () => ({
    id: ROOM,
    kind: "course",
    course_id: COURSE,
    status: "active",
  }),
  findMember: async () => ({ room_role: "member", state: "active" }),
  listActiveRestrictions: async () => [],
  listMemberRoomIds: async () => [],
  listCourseRoomIds: async (_db: unknown, courseIds: readonly string[]) =>
    courseIds.includes(COURSE) ? [{ id: ROOM, course_id: COURSE }] : [],
} as unknown as ChatRepository;

const access = createChatAccess(repository);
const views = createRoomViews({ repository, access });

const read = () => views.assertCanRead(database, LEARNER, ROOM);
const mayPost = () => access.canParticipateInCourse(database, LEARNER, COURSE);
const listed = () => views.visibleRoomIds(database, LEARNER, []);

beforeEach(() => {
  clearAllCaches();
  grant = { status: "active", valid_until: null };
  courseStatus = "published";
});

for (const [how, takeAway] of [
  ["a refund or removal", () => (grant!.status = "revoked")],
  ["expiry", () => (grant!.valid_until = new Date(Date.now() - 1_000))],
] as const) {
  void it(`closes the course chat at once after ${how}`, async () => {
    await read();
    assert.equal(await mayPost(), true);
    assert.deepEqual(await listed(), [ROOM]);

    takeAway();

    await assert.rejects(read(), { code: "CHAT_NO_ACCESS" });
    assert.equal(await mayPost(), false);
    assert.deepEqual(await listed(), []);
  });
}

void it("opens the course chat at once when access is given", async () => {
  grant = null;
  await assert.rejects(read(), { code: "CHAT_NO_ACCESS" });
  assert.deepEqual(await listed(), []);

  grant = { status: "active", valid_until: null };

  await read();
  assert.equal(await mayPost(), true);
  assert.deepEqual(await listed(), [ROOM]);
});

void it("forgets a course's state when that course changes", async () => {
  assert.equal(
    (await access.courseGate(database, COURSE))?.status,
    "published",
  );
  courseStatus = "draft";

  invalidateCache([cacheTags.course(COURSE)]);

  assert.equal((await access.courseGate(database, COURSE))?.status, "draft");
});
