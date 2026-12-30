/**
 * What a learner did offline is sent when the internet is back, and sent
 * again when no answer came. Through the real API: a comment, a reply or a
 * note sent twice under the id the app gave it is there once, and saving or
 * following twice stays saved or followed.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const course = await createCourse(flow, { pricing: "free" });
const lessonId = course.lessons[0]!.id;

async function learner() {
  const { client } = await signedUpLearner(flow);
  await enrollForFree(client, course);
  return client;
}

const THREADS = `/v1/courses/${course.id}/lessons/${lessonId}/threads`;
const comment = (id: string | undefined, content = "Written on the train") => ({
  ...(id ? { id } : {}),
  courseId: course.id,
  lessonId,
  kind: "comment",
  content,
});

interface Entry {
  id: string;
  content: string;
}

async function post(client: FlowClient, path: string, body: object) {
  const answer = await client.post<Entry>(path, body);
  assert.equal(answer.status, 201, JSON.stringify(answer.body.error));
  return answer.body.data!;
}

const countOf = async (
  table: "learning_threads" | "learning_replies" | "learning_notes",
  id: string,
) =>
  (
    await flow.database
      .selectFrom(table)
      .select("id")
      .where("id", "=", id)
      .execute()
  ).length;

await test("a comment sent again is the same comment, and its first words stay", async () => {
  const client = await learner();
  const id = randomUUID();
  const first = await post(client, THREADS, comment(id));
  assert.equal(first.id, id);
  const second = await post(client, THREADS, comment(id, "Other words"));
  assert.equal(second.id, id);
  assert.equal(second.content, first.content);
  assert.equal(await countOf("learning_threads", id), 1);
});

await test("a comment sent from two places at the same moment is posted once", async () => {
  const client = await learner();
  const id = randomUUID();
  const sent = await Promise.all(
    Array.from({ length: 5 }, () => post(client, THREADS, comment(id))),
  );
  assert.deepEqual(new Set(sent.map((entry) => entry.id)), new Set([id]));
  assert.equal(await countOf("learning_threads", id), 1);
});

await test("a reply sent again is one reply, and is counted once", async () => {
  const client = await learner();
  const thread = await post(client, THREADS, comment(undefined));
  const id = randomUUID();
  const replies = `/v1/threads/${thread.id}/replies`;
  await post(client, replies, { id, content: "Same here" });
  await post(client, replies, { id, content: "Same here" });
  assert.equal(await countOf("learning_replies", id), 1);
  const { body } = await client.get<{ repliesCount: number }>(
    `/v1/threads/${thread.id}`,
  );
  assert.equal(body.data!.repliesCount, 1);
});

await test("a note sent again is one note", async () => {
  const client = await learner();
  const id = randomUUID();
  const note = { id, courseId: course.id, lessonId, content: "Remember this" };
  await post(client, "/v1/notes", note);
  await post(client, "/v1/notes", note);
  assert.equal(await countOf("learning_notes", id), 1);
});

await test("an id that is another learner's entry is refused, and nothing of it is told", async () => {
  const author = await learner();
  const other = await learner();
  const id = randomUUID();
  await post(author, THREADS, comment(id, "Only the author's"));
  const answer = await other.post(THREADS, comment(id, "Mine"));
  assert.equal(answer.status, 409);
  assert.equal(
    JSON.stringify(answer.body).includes("Only the author's"),
    false,
  );
});

await test("saved and followed twice stays so; without the wanted state it switches, as before", async () => {
  const client = await learner();
  const { id } = await post(client, THREADS, comment(undefined));
  for (const [action, state] of [
    ["bookmark", "bookmarked"],
    ["follow", "following"],
  ] as const) {
    const press = async (body?: object) => {
      const answer = await client.post<Record<string, boolean>>(
        `/v1/threads/${id}/${action}`,
        body,
      );
      assert.equal(answer.status, 200, JSON.stringify(answer.body.error));
      return answer.body.data![state];
    };
    await press({ wanted: false });
    assert.equal(await press({ wanted: true }), true);
    assert.equal(await press({ wanted: true }), true);
    assert.equal(await press({ wanted: false }), false);
    assert.equal(await press({ wanted: false }), false);
    assert.equal(await press({}), true);
    assert.equal(await press(), false);
  }
});

await test("mark all read, sent an hour later, leaves what came meanwhile unread", async () => {
  const { client, userId } = await signedUpLearner(flow);
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000);
  const [seen, came] = await flow.database
    .insertInto("notifications")
    .values(
      [90, 30].map((minutes) => ({
        id: randomUUID(),
        recipient_user_id: userId,
        type: "learning.reminder",
        category: "learning" as const,
        title: "News",
        body: "Something new",
        source_event_id: randomUUID(),
        deep_link: null,
        read_at: null,
        archived_at: null,
        created_at: minutesAgo(minutes),
      })),
    )
    .returning("id")
    .execute();
  const unread = async () =>
    (
      await flow.database
        .selectFrom("notifications")
        .select("id")
        .where("recipient_user_id", "=", userId)
        .where("read_at", "is", null)
        .execute()
    ).map(({ id }) => id);
  const press = (body?: object) =>
    client.post("/v1/notifications/read-all", body);
  assert.ok((await unread()).includes(seen!.id));
  assert.equal((await press({ ageMs: 3_600_000 })).status, 200);
  assert.deepEqual(await unread(), [came!.id]);
  // Older apps send nothing: everything is read, as before.
  assert.equal((await press()).status, 200);
  assert.deepEqual(await unread(), []);
});

await flow.close();
