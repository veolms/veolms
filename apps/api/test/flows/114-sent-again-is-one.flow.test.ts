/**
 * What a learner did offline is sent when the internet is back, and sent
 * again when no answer came. Through the real API: a comment, a reply or a
 * note sent twice under the id the app gave it is there once, and saving or
 * following twice stays saved or followed. Nothing is done in the name of
 * someone who signed in on the same browser meanwhile.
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

/** A note changed on this device while it also changed elsewhere. */
async function noteChangedTwice() {
  const client = await learner();
  const first = "The first words";
  const note = await post(client, "/v1/notes", {
    courseId: course.id,
    lessonId,
    content: first,
  });
  const path = `/v1/notes/${note.id}`;
  const change = async (body: object) => {
    const answer = await client.patch<Entry & { otherVersionId?: string }>(
      path,
      body,
    );
    assert.equal(answer.status, 200, JSON.stringify(answer.body.error));
    return answer.body.data!;
  };
  const otherVersionId = randomUUID();
  await change({ content: "Changed on the laptop" });
  const mine = {
    content: "Changed on the train",
    basedOn: first,
    otherVersionId,
  };
  const other = async () =>
    (
      await client.get<Entry & { visibility: string }>(
        `/v1/notes/${otherVersionId}`,
      )
    ).body.data;
  return { client, note, path, change, mine, other, otherVersionId, first };
}

await test("a note changed offline after it changed elsewhere: the newest is shown, the other one kept", async () => {
  const { change, mine, other, otherVersionId } = await noteChangedTwice();
  const saved = await change({ ...mine, ageMs: 0 });
  assert.equal(saved.content, "Changed on the train");
  assert.equal(saved.otherVersionId, otherVersionId);
  const kept = await other();
  assert.match(kept!.content, /Changed on the laptop/u);
  assert.equal(kept!.visibility, "private");
  // The answer was lost: sent again it makes no second one.
  await change({ ...mine, ageMs: 5_000 });
  assert.equal(await countOf("learning_notes", otherVersionId), 1);
  assert.match((await other())!.content, /Changed on the laptop/u);
});

await test("a note changed offline before it changed elsewhere: the newer one stays, what was written offline is kept", async () => {
  const { change, mine, other } = await noteChangedTwice();
  const saved = await change({ ...mine, ageMs: 3_600_000 });
  assert.equal(saved.content, "Changed on the laptop");
  assert.match((await other())!.content, /Changed on the train/u);
});

await test("a note nobody else changed makes no other version, also when it is sent again", async () => {
  const { client, change, note, otherVersionId } = await noteChangedTwice();
  const mine = {
    content: "Changed on the train",
    basedOn: "Changed on the laptop",
    otherVersionId,
    ageMs: 0,
  };
  // Hearts and who may see it are no change of its words.
  await change({ visibility: "unlisted" });
  assert.equal((await change(mine)).otherVersionId, undefined);
  assert.equal((await change(mine)).content, "Changed on the train");
  assert.equal(await countOf("learning_notes", otherVersionId), 0);
});

await test("an id of another learner's note is refused as the other version", async () => {
  const { client, path, mine } = await noteChangedTwice();
  const stranger = await learner();
  const id = randomUUID();
  await post(stranger, "/v1/notes", {
    id,
    courseId: course.id,
    lessonId,
    content: "Only the stranger's",
  });
  const answer = await client.patch(path, {
    ...mine,
    ageMs: 0,
    otherVersionId: id,
  });
  assert.equal(answer.status, 409);
});

await test("a note from the notes editor keeps its other version as a document", async () => {
  const client = await learner();
  const doc = (text: string) => ({
    schemaVersion: 1,
    blocks: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });
  const note = await post(client, "/v1/notes", {
    courseId: course.id,
    lessonId,
    doc: doc("First"),
  });
  const path = `/v1/notes/${note.id}`;
  await client.patch(path, { doc: doc("Laptop") });
  const otherVersionId = randomUUID();
  const answer = await client.patch<Entry>(path, {
    doc: doc("Train"),
    basedOn: note.content,
    otherVersionId,
    ageMs: 0,
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.body.error));
  const kept = await client.get<{ doc: object | null; plainText: string }>(
    `/v1/notes/${otherVersionId}`,
  );
  assert.ok(kept.body.data?.doc);
  assert.match(kept.body.data.plainText, /Laptop/u);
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

await test("what one person did is refused with the session of another", async () => {
  const first = await signedUpLearner(flow, "didit");
  const second = await learner();
  const requests: ["POST" | "PUT", string, object][] = [
    ["POST", THREADS, comment(randomUUID(), "Not in your name")],
    ["POST", "/v1/interactions/likes", {}],
    ["PUT", "/v1/notification-preferences", {}],
    ["POST", `/v1/quiz-assignments/${randomUUID()}/offline-attempts`, {}],
    ["POST", "/v1/attachments/initiate", {}],
  ];
  for (const [method, url, body] of requests) {
    const refused = await second.request(method, url, body, {
      "x-chat-account": first.userId,
    });
    assert.equal(refused.status, 409, `${method} ${url}`);
    assert.equal(
      (refused.body as { error?: { code?: string } }).error?.code,
      "CHAT_OTHER_ACCOUNT",
    );
  }
  const { body } = await second.get<{ threads: Entry[] }>(THREADS);
  assert.ok(
    body.data!.threads.every(({ content }) => !/in your name/u.test(content)),
  );
});

await flow.close();
