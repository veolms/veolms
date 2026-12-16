/**
 * The Discussions page's numbered pages through the real API: `page` skips
 * to that page, sends the list's `total` and no cursor to a next page, the
 * pages together hold every post once, and Bookmarks can be listed oldest
 * first.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { signedInAdmin, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const course = await createCourse(flow, {
  title: "Numbered Pages Course",
  pricing: "free",
});
const lessonId = course.lessons[0]!.id;

function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

interface WorkspacePage {
  items: { id: string }[];
  nextCursor: string | null;
  total?: number;
}

async function list(query: string): Promise<WorkspacePage> {
  return ok<WorkspacePage>(
    await admin.get<WorkspacePage>(`/v1/discussions/workspace?${query}`),
  );
}

async function postComment(n: number) {
  const thread = ok<{ id: string }>(
    await admin.post(`/v1/courses/${course.id}/lessons/${lessonId}/threads`, {
      courseId: course.id,
      lessonId,
      kind: "comment",
      content: `Numbered page comment ${n}`,
      visibility: "public",
    }),
    201,
  );
  return thread.id;
}

/** Five comments, written in order (distinct `created_at`). */
const ids: string[] = [];
for (let n = 1; n <= 5; n += 1) {
  ids.push(await postComment(n));
  await new Promise((resolve) => setTimeout(resolve, 15));
}
const base = `tab=comments&courseId=${course.id}`;

await test("A numbered page sends the total and no next cursor", async () => {
  const first = await list(`${base}&sort=oldest&limit=2&page=1`);
  assert.equal(first.total, 5);
  assert.equal(first.nextCursor, null);
  assert.deepEqual(
    first.items.map((item) => item.id),
    ids.slice(0, 2),
  );
});

await test("The pages together hold every post once, in order", async () => {
  const pages = await Promise.all(
    [1, 2, 3].map((page) => list(`${base}&sort=oldest&limit=2&page=${page}`)),
  );
  assert.deepEqual(
    pages.flatMap((page) => page.items.map((item) => item.id)),
    ids,
  );
  // Newest first, the last page holds the oldest.
  const last = await list(`${base}&sort=latest&limit=2&page=3`);
  assert.deepEqual(
    last.items.map((item) => item.id),
    [ids[0]],
  );
});

await test("A page past the end is empty but still counts the list", async () => {
  const beyond = await list(`${base}&limit=2&page=9`);
  assert.deepEqual(beyond.items, []);
  assert.equal(beyond.total, 5);
});

await test("A search counts only what it finds", async () => {
  const found = await list(`${base}&search=comment%203&page=1`);
  assert.equal(found.total, 1);
  assert.deepEqual(
    found.items.map((item) => item.id),
    [ids[2]],
  );
});

await test("Without a page the cursor paging is as before", async () => {
  const first = await list(`${base}&limit=2`);
  assert.equal(first.total, undefined);
  assert.ok(first.nextCursor, "a cursor to the next page");
});

await test("Bookmarks list newest or oldest first", async () => {
  for (const id of ids.slice(0, 3)) {
    ok(await admin.post(`/v1/threads/${id}/bookmark`, {}));
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  const saved = `tab=saved&courseId=${course.id}&page=1`;
  const oldest = await list(`${saved}&sort=oldest`);
  assert.equal(oldest.total, 3);
  assert.deepEqual(
    oldest.items.map((item) => item.id),
    ids.slice(0, 3),
  );
  const newest = await list(saved);
  assert.deepEqual(
    newest.items.map((item) => item.id),
    ids.slice(0, 3).reverse(),
  );
});

await flow.close();
