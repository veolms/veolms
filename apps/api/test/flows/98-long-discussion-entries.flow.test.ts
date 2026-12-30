/**
 * A post, reply or note stored longer than anyone may write it here (brought
 * in from another platform) loads whole, and so does the list it is in.
 * Writing one that long is still refused.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const course = await createCourse(flow, { pricing: "free" });
const { client } = await signedUpLearner(flow, "longposts");
await enrollForFree(client, course);
const lessonId = course.lessons[0]!.id;
const lessonUrl = `/v1/courses/${course.id}/lessons/${lessonId}`;
const base = { courseId: course.id, lessonId };

test.after(async () => {
  await flow.close();
});

interface Entry {
  id: string;
  title?: string | null;
  content: string;
  plainText: string;
}

const LONG_TITLE = "A long title ".repeat(30).trim();
const LONG_POST = "A long comment. ".repeat(1_500).trim();
const LONG_REPLY = "A long answer. ".repeat(1_500).trim();
const LONG_NOTE = "A long note. ".repeat(4_500).trim();

async function write(url: string, body: Record<string, unknown>) {
  const written = await client.post<Entry>(url, body);
  assert.equal(written.status, 201, JSON.stringify(written.body));
  return written.body.data!.id;
}

const threadId = await write(`${lessonUrl}/threads`, {
  ...base,
  content: "Short",
});
const threadUrl = `/v1/threads/${threadId}`;
const replyId = await write(`${threadUrl}/replies`, { content: "Short" });
const noteId = await write("/v1/notes", { ...base, content: "Short" });
const saved = await client.post(`${threadUrl}/bookmark`, {});
assert.equal(saved.status, 200, JSON.stringify(saved.body));

// Straight into the database: the API takes nothing this long.
await flow.database
  .updateTable("learning_threads")
  .set({ title: LONG_TITLE, content: LONG_POST, plain_text: LONG_POST })
  .where("id", "=", threadId)
  .execute();
await flow.database
  .updateTable("learning_replies")
  .set({ content: LONG_REPLY, plain_text: LONG_REPLY })
  .where("id", "=", replyId)
  .execute();
await flow.database
  .updateTable("learning_notes")
  .set({ title: LONG_TITLE, content: LONG_NOTE, plain_text: LONG_NOTE })
  .where("id", "=", noteId)
  .execute();

async function read<T>(url: string, from: FlowClient = client): Promise<T> {
  const answer = await from.get<T>(url);
  assert.equal(
    answer.status,
    200,
    `${url}: ${JSON.stringify(answer.body.error)}`,
  );
  return answer.body.data!;
}

function isWhole(entry: Entry | undefined, text: string, title?: string) {
  assert.ok(entry, "it is in the answer");
  // Not assert.equal: a failure would print both texts.
  assert.ok(entry.content === text, "all of its content");
  assert.ok(entry.plainText === text, "all of its plain text");
  if (title) assert.equal(entry.title, title);
}

for (const search of ["", "?search=long"])
  test(`the lesson's list loads with an over-long comment and note${search && ", also in a search"}`, async () => {
    const { items } = await read<{
      items: Array<{ entityId: string; thread?: Entry; note?: Entry }>;
    }>(`${lessonUrl}/discussions${search}`);
    const entry = (id: string) => items.find((item) => item.entityId === id);
    isWhole(entry(threadId)?.thread, LONG_POST, LONG_TITLE);
    isWhole(entry(noteId)?.note, LONG_NOTE, LONG_TITLE);
  });

test("the replies load with an over-long one", async () => {
  const { replies } = await read<{ replies: Entry[] }>(`${threadUrl}/replies`);
  isWhole(replies[0], LONG_REPLY);
});

test("an over-long comment opens by itself and is in the lists of threads", async () => {
  isWhole(await read<Entry>(threadUrl), LONG_POST, LONG_TITLE);
  for (const url of [
    `${lessonUrl}/threads`,
    `/v1/threads?courseId=${course.id}`,
  ]) {
    const { threads } = await read<{ threads: Entry[] }>(url);
    isWhole(
      threads.find((thread) => thread.id === threadId),
      LONG_POST,
      LONG_TITLE,
    );
  }
});

test("an over-long note opens by itself and is in the list of notes", async () => {
  isWhole(await read<Entry>(`/v1/notes/${noteId}`), LONG_NOTE, LONG_TITLE);
  const { notes } = await read<{ notes: Entry[] }>(
    `/v1/notes?courseId=${course.id}`,
  );
  isWhole(
    notes.find((note) => note.id === noteId),
    LONG_NOTE,
    LONG_TITLE,
  );
});

test("the Discussions page shows it, also among the saved ones and in a search", async () => {
  for (const query of ["tab=all", "tab=saved", "tab=all&search=long"]) {
    const { items } = await read<{ items: Entry[] }>(
      `/v1/discussions/workspace?${query}`,
    );
    isWhole(
      items.find((item) => item.id === threadId),
      LONG_POST,
      LONG_TITLE,
    );
  }
});

test("an edit that leaves the words alone is answered with all of them", async () => {
  for (const [url, text] of [
    [threadUrl, LONG_POST],
    [`/v1/replies/${replyId}`, LONG_REPLY],
    [`/v1/notes/${noteId}`, LONG_NOTE],
  ] as const) {
    const edited = await client.patch<Entry>(url, { timestampSeconds: 5 });
    assert.equal(edited.status, 200, `${url}: ${edited.body.error?.message}`);
    isWhole(edited.body.data, text);
  }
});

test("writing one over the limit is refused, new or as an edit", async () => {
  const post = "a".repeat(20_001);
  const note = "a".repeat(50_001);
  const refused = await Promise.all([
    client.post(`${lessonUrl}/threads`, { ...base, content: post }),
    client.patch(threadUrl, { content: post }),
    client.post(`${threadUrl}/replies`, { content: post }),
    client.patch(`/v1/replies/${replyId}`, { content: post }),
    client.post("/v1/notes", { ...base, content: note }),
    client.patch(`/v1/notes/${noteId}`, { content: note }),
  ]);
  assert.deepEqual(
    refused.map((answer) => answer.status),
    [400, 400, 400, 400, 400, 400],
  );
});
