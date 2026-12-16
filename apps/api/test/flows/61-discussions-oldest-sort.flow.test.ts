/**
 * The staff Discussions page's "Oldest" sort through the real API: Comments,
 * Q&A and Notes list the oldest posts first, paging by cursor keeps that
 * order without repeats, and the default order is still newest first.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { signedInAdmin, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const course = await createCourse(flow, {
  title: "Oldest Sort Course",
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
  items: { id: string; title?: string | null }[];
  nextCursor: string | null;
}

async function list(query: string): Promise<WorkspacePage> {
  return ok<WorkspacePage>(
    await admin.get<WorkspacePage>(`/v1/discussions/workspace?${query}`),
  );
}

async function post(kind: "comment" | "question", n: number) {
  const thread = ok<{ id: string }>(
    await admin.post(`/v1/courses/${course.id}/lessons/${lessonId}/threads`, {
      courseId: course.id,
      lessonId,
      kind,
      title: kind === "question" ? `Question ${n}` : undefined,
      content: `A ${kind} number ${n}`,
      visibility: "public",
    }),
    201,
  );
  return thread.id;
}

async function postNote(n: number) {
  const note = ok<{ id: string }>(
    await admin.post("/v1/notes", {
      courseId: course.id,
      lessonId,
      visibility: "public",
      doc: {
        schemaVersion: 1,
        blocks: [
          { type: "paragraph", content: [{ type: "text", text: `Note ${n}` }] },
        ],
      },
    }),
    201,
  );
  return note.id;
}

/** Creation order is the order of `created_at`; make sure it is distinct. */
async function inOrder(make: (n: number) => Promise<string>) {
  const ids: string[] = [];
  for (let n = 1; n <= 3; n += 1) {
    ids.push(await make(n));
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  return ids;
}

async function checkTab(tab: string, ids: string[]) {
  const base = `tab=${tab}&courseId=${course.id}`;
  const own = (page: WorkspacePage) =>
    page.items.map((item) => item.id).filter((id) => ids.includes(id));

  assert.deepEqual(own(await list(`${base}&sort=oldest`)), ids);

  // Paging by cursor keeps the order and never repeats a post.
  const first = await list(`${base}&sort=oldest&limit=2`);
  assert.equal(first.items.length, 2);
  assert.ok(first.nextCursor, "a second page is offered");
  const second = await list(
    `${base}&sort=oldest&limit=2&cursor=${first.nextCursor}`,
  );
  assert.deepEqual(
    [...first.items, ...second.items].map((item) => item.id),
    ids,
  );

  // A cursor from another sort is refused rather than skipping posts.
  const newest = await list(`${base}&sort=latest&limit=2`);
  const mixed = await admin.get(
    `/v1/discussions/workspace?${base}&sort=oldest&limit=2&cursor=${newest.nextCursor}`,
  );
  assert.equal(mixed.status, 400);

  // Without a sort the newest come first, as before.
  assert.deepEqual(own(await list(base)), [...ids].reverse());
}

await test("Comments list the oldest first, and paging keeps that order", async () => {
  await checkTab("comments", await inOrder((n) => post("comment", n)));
});

await test("Q&A lists the oldest question first, and paging keeps that order", async () => {
  await checkTab("q-and-a", await inOrder((n) => post("question", n)));
});

await test("Notes list the oldest first, and paging keeps that order", async () => {
  await checkTab("notes", await inOrder((n) => postNote(n)));
});

await flow.close();
