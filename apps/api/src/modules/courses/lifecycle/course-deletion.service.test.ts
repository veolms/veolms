import { test } from "node:test";
import assert from "node:assert/strict";
import { createCourseDeletionService } from "./course-deletion.service.ts";
import { createMediaRetentionService } from "../../media/index.ts";
import { VeoMediaError } from "../../../services/veo-media.ts";

type Row = Record<string, unknown>;

/**
 * Just enough of Kysely over in-memory tables: `=`, `!=`, `in`, `not in` and
 * prefix `like` filters
 * (callback filters pass everything), and transactions that roll back.
 */
function fakeDatabase(tables: Record<string, Row[]>, failOn?: string) {
  const state = { inTransaction: false };
  const rowsOf = (table: string) => (tables[table.split(" ")[0]!] ??= []);
  function chain(table: string, run: (rows: Row[]) => unknown) {
    const filters: Array<(row: Row) => boolean> = [];
    const query: Record<string, unknown> = {};
    for (const name of [
      "select",
      "selectAll",
      "innerJoin",
      "orderBy",
      "limit",
      "forUpdate",
      "skipLocked",
      "returning",
    ]) {
      query[name] = () => query;
    }
    query.where = (column: unknown, op?: string, value?: unknown) => {
      if (typeof column === "string") {
        const key = column.split(".").pop()!;
        filters.push((row) =>
          op === "="
            ? row[key] === value
            : op === "!="
              ? row[key] !== value
              : op === "in"
                ? (value as unknown[]).includes(row[key])
                : op === "not in"
                  ? !(value as unknown[]).includes(row[key])
                  : op === "like"
                    ? String(row[key]).startsWith(String(value).slice(0, -1))
                    : true,
        );
      }
      return query;
    };
    const rows = () => rowsOf(table).filter((r) => filters.every((f) => f(r)));
    query.execute = async () => run(rows());
    query.executeTakeFirst = async () => {
      const result = run(rows());
      return Array.isArray(result) ? result[0] : result;
    };
    return query;
  }
  const db = {
    selectFrom: (table: string) =>
      chain(table, (rows) => rows.map((r) => ({ ...r }))),
    insertInto: (table: string) => ({
      values: (values: Row | Row[]) => ({
        execute: async () => {
          rowsOf(table).push(...[values].flat().map((v) => ({ ...v })));
        },
      }),
    }),
    updateTable(table: string) {
      let set: Row = {};
      const query = chain(table, (rows) => {
        for (const row of rows) {
          for (const [key, value] of Object.entries(set)) {
            // sql`attempt_count + 1`
            row[key] =
              value && typeof value === "object" && !(value instanceof Date)
                ? Number(row[key] ?? 0) + 1
                : value;
          }
        }
        return rows.map((r) => ({ ...r }));
      });
      query.set = (values: Row) => ((set = values), query);
      return query;
    },
    deleteFrom: (table: string) =>
      chain(table, (rows) => {
        if (table === failOn) throw new Error(`${table} delete failed`);
        tables[table] = rowsOf(table).filter((r) => !rows.includes(r));
        return { numDeletedRows: BigInt(rows.length) };
      }),
    transaction: () => ({
      async execute(fn: (trx: unknown) => Promise<unknown>) {
        const saved = structuredClone(tables);
        state.inTransaction = true;
        try {
          return await fn(db);
        } catch (error) {
          for (const key of Object.keys(tables)) delete tables[key];
          Object.assign(tables, saved);
          throw error;
        } finally {
          state.inTransaction = false;
        }
      },
    }),
  };
  return { db, state };
}

function courseInBin(): Record<string, Row[]> {
  const past = new Date(Date.now() - 60_000);
  return {
    course_deletion_jobs: [
      {
        id: "job-1",
        course_id: "c1",
        status: "scheduled",
        scheduled_for: past,
        attempt_count: 0,
      },
    ],
    courses: [{ id: "c1", deleted_at: past, thumbnail_media_id: null }],
    course_lessons: [
      {
        id: "l1",
        course_id: "c1",
        content_media_id: "m1",
        thumbnail_media_id: null,
      },
    ],
    media_assets: [
      {
        id: "m1",
        type: "video",
        storage_key: "protected/m1.mp4",
        veo_media_video_id: "vid_1",
      },
    ],
  };
}

function serviceWith(
  db: unknown,
  deleteVideo: (id: string) => Promise<unknown>,
) {
  return createCourseDeletionService({
    database: db as never,
    storage: {
      deleteObject: async () => {},
      deletePrefix: async () => {},
    } as never,
    veoMedia: { deleteVideo } as never,
  });
}

void test("a purge that rolls back deletes nothing at Veo Media", async () => {
  const tables = courseInBin();
  const { db } = fakeDatabase(tables, "courses");
  const deleted: string[] = [];
  const result = await serviceWith(db, async (id) =>
    deleted.push(id),
  ).purgeDueCourses();

  assert.equal(result.failed, 1);
  assert.deepEqual(deleted, []);
  assert.equal(tables.media_assets!.length, 1);
  assert.equal(tables.course_deletion_storage_items?.length ?? 0, 0);
});

void test("a committed purge deletes the course's Veo Media video after the commit", async () => {
  const tables = courseInBin();
  const { db, state } = fakeDatabase(tables);
  const calls: Array<{ id: string; inTransaction: boolean }> = [];
  const result = await serviceWith(db, async (id) => {
    calls.push({ id, inTransaction: state.inTransaction });
  }).purgeDueCourses();

  assert.equal(result.completed, 1);
  assert.deepEqual(calls, [{ id: "vid_1", inTransaction: false }]);
  assert.equal(tables.media_assets!.length, 0);
  assert.equal(tables.course_deletion_storage_items!.length, 0);
});

void test("a Veo Media video already gone (404) counts as deleted", async () => {
  const tables = courseInBin();
  const { db } = fakeDatabase(tables);
  const result = await serviceWith(db, async () => {
    throw new VeoMediaError(404, "not_found", "No such video.");
  }).purgeDueCourses();

  assert.equal(result.storage.failed, 0);
  assert.equal(tables.course_deletion_storage_items!.length, 0);
});

void test("when Veo Media is down, its delete is kept and retried later", async () => {
  const tables = courseInBin();
  const { db } = fakeDatabase(tables);
  const result = await serviceWith(db, async () => {
    throw new VeoMediaError(503, "unavailable", "Down.");
  }).purgeDueCourses();

  // The course is gone either way; only the Veo Media delete waits.
  assert.equal(result.completed, 1);
  assert.equal(result.storage.failed, 1);
  const kept = tables.course_deletion_storage_items!.filter(
    (item) => item.delete_mode === "veo-media",
  );
  assert.equal(kept.length, 1);
  assert.equal(kept[0]!.status, "failed");
  assert.ok((kept[0]!.next_attempt_at as Date) > new Date());
});

/** Purges a course holding these assets and returns the files left in storage. */
async function filesLeftAfterPurge(
  assets: Row[],
  files: string[],
  otherLessons: Row[] = [],
) {
  const tables = courseInBin();
  tables.media_assets = assets;
  tables.course_lessons = [
    ...assets.map((asset) => ({
      id: `lesson-${String(asset.id)}`,
      course_id: "c1",
      content_media_id: asset.id,
    })),
    ...otherLessons,
  ];
  const { db } = fakeDatabase(tables);
  const left = new Set(files);
  await createCourseDeletionService({
    database: db as never,
    storage: {
      deleteObject: async (key: string) => void left.delete(key),
      deletePrefix: async (prefix: string) => {
        for (const key of left) if (key.startsWith(prefix)) left.delete(key);
      },
    } as never,
    veoMedia: null,
  }).purgeDueCourses();
  return [...left].sort();
}

const image = (id: string, storageKey: string): Row => ({
  id,
  type: "image",
  storage_key: storageKey,
});

const sizesIn = (folder: string) =>
  ["original.jpg", "160.webp", "1280.webp", "full.webp"].map(
    (name) => `${folder}/${name}`,
  );

void test("a purged picture's resized copies go with it, a neighbour's stay", async () => {
  for (const root of ["public", "protected"]) {
    const neighbour = sizesIn(`${root}/thumbnails/p10`);
    const left = await filesLeftAfterPurge(
      [image("p1", `${root}/thumbnails/p1/original.jpg`)],
      [...sizesIn(`${root}/thumbnails/p1`), ...neighbour],
    );
    assert.deepEqual(left, neighbour.sort());
  }
});

void test("a picture another course uses keeps its whole folder", async () => {
  const files = sizesIn("public/thumbnails/p1");
  const left = await filesLeftAfterPurge(
    [image("p1", "public/thumbnails/p1/original.jpg")],
    files,
    [{ id: "l2", course_id: "c2", content_media_id: "p1" }],
  );
  assert.deepEqual(left, files.sort());
});

void test("a picture outside its own folder loses only its own file", async () => {
  const files = [
    ...sizesIn("public/thumbnails/other"),
    ...sizesIn("public/thumbnails/p1"),
  ];
  const left = await filesLeftAfterPurge(
    [image("p1", "public/thumbnails/other/original.jpg")],
    files,
  );
  assert.deepEqual(
    left,
    files
      .filter((key) => key !== "public/thumbnails/other/original.jpg")
      .sort(),
  );
});

void test("a folder another asset's file is in is not deleted", async () => {
  const files = sizesIn("public/thumbnails/p1");
  const tables = [image("p1", "public/thumbnails/p1/original.jpg")];
  const copy = image("p2", "public/thumbnails/p1/full.webp");
  const { db } = fakeDatabase({ media_assets: [...tables, copy] });
  const objects = await createMediaRetentionService({
    database: db as never,
  }).getStorageObjectsForMedia(["p1"]);
  assert.deepEqual(objects, [
    { mediaId: "p1", storageKey: files[0], deleteMode: "object" },
  ]);
});

void test("a purged video's thumbnail folder goes with it", async () => {
  const neighbour = "public/thumbnails/v2/original.webp";
  const left = await filesLeftAfterPurge(
    [{ id: "v1", type: "video", storage_key: "protected/media/u1/v1.mp4" }],
    [
      "protected/media/u1/v1.mp4",
      "public/thumbnails/v1/original.webp",
      "public/thumbnails/v1/240.webp",
      neighbour,
    ],
  );
  assert.deepEqual(left, [neighbour]);
});
