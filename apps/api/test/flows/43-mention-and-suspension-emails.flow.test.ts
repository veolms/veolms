/**
 * Emails one person can make the academy send to another: an @mention
 * notifies each person once for each post, only from a post others can see
 * and only so many times an hour, whatever characters the username has; a suspension notifies when it begins, once
 * a day for each course. Also: a note's tags and an upload's text fields are
 * capped.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const flow = await startFlowApp();
// See 16-web-push: earlier files' codes are moved a day back.
await sql`
  update otp_codes set created_at = created_at - interval '25 hours'
  where identifier = ${FLOW_ADMIN.email}
`.execute(flow.database);
const admin = await signedInAdmin(flow);
const course = await createCourse(flow, { pricing: "free" });
const lessonId = course.lessons[0]!.id;
const where = { courseId: course.id, lessonId };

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

async function enrolled(name: string) {
  const person = await signedUpLearner(flow, name);
  ok(await enrollForFree(person.client, course));
  return person;
}
type Person = Awaited<ReturnType<typeof enrolled>>;

/** Notifications queued for `userId` of one type. */
async function queued(type: string, userId: string) {
  const rows = await flow.database
    .selectFrom("outbox_events")
    .select("dedupe_key")
    .where("event_type", "=", type)
    .where(sql<string>`payload->>'recipientUserId'`, "=", userId)
    .execute();
  return rows.length;
}
const mentions = (userId: string) => queued("user.mentioned", userId);

async function writeNote(author: Person, visibility: string, content: string) {
  return ok<{ id: string }>(
    await author.client.post("/v1/notes", { ...where, visibility, content }),
    201,
  ).id;
}

async function changeNote(author: Person, id: string, body: unknown) {
  ok(await author.client.patch(`/v1/notes/${id}`, body));
}

async function writeThread(
  author: Person,
  visibility: string,
  content: string,
) {
  return ok<{ id: string }>(
    await author.client.post(
      `/v1/courses/${course.id}/lessons/${lessonId}/threads`,
      { ...where, kind: "comment", visibility, content },
    ),
    201,
  ).id;
}

await test("hiding and sharing a note again does not notify the same person again", async () => {
  const author = await enrolled("mentiona");
  const named = await enrolled("mentionb");
  const id = await writeNote(author, "public", `Hi @${named.learner.username}`);
  assert.equal(await mentions(named.userId), 1);

  for (let i = 0; i < 3; i += 1) {
    await changeNote(author, id, { visibility: "private" });
    await changeNote(author, id, { visibility: "public" });
  }
  await changeNote(author, id, { content: "Nobody now" });
  await changeNote(author, id, {
    content: `Back again @${named.learner.username}`,
  });
  assert.equal(await mentions(named.userId), 1);

  // The mention itself is in place, as before.
  const rows = await flow.database
    .selectFrom("learning_mentions")
    .select("mentioned_user_id")
    .where("source_id", "=", id)
    .execute();
  assert.deepEqual(
    rows.map((row) => row.mentioned_user_id),
    [named.userId],
  );
});

/** Someone enrolled whose username is `username`, set in their settings. */
async function enrolledAs(username: string) {
  const person = await enrolled("renamed");
  ok(await person.client.patch("/v1/auth/me", { username }));
  return person;
}

await test("a username with underscores is told, in a comment, an answer and a note", async () => {
  const author = await enrolled("mentionj");
  const two = await enrolledAs("john_doe_99");
  const one = await enrolledAs("jane_doe");

  const thread = await writeThread(author, "public", "Hi @john_doe_99");
  assert.equal(await mentions(two.userId), 1);
  await writeThread(author, "public", "@jane_doe please open my_file");
  assert.equal(await mentions(one.userId), 1);

  ok(
    await author.client.post(`/v1/threads/${thread}/replies`, {
      content: "And you, @john_doe_99 and @jane_doe",
    }),
    201,
  );
  await writeNote(author, "public", "For @john_doe_99 and @jane_doe");
  assert.equal(await mentions(two.userId), 3);
  assert.equal(await mentions(one.userId), 3);

  // The notification quotes the comment as it was written.
  const quoted = await sql<{ context: string }>`
    select payload->>'context' as context from outbox_events
    where event_type = 'user.mentioned'
      and payload->>'recipientUserId' = ${one.userId}
    order by occurred_at limit 1
  `.execute(flow.database);
  assert.equal(quoted.rows[0]?.context, "@jane_doe please open my_file");
});

await test("a username with dots or hyphens is told, and nobody whose name it starts with", async () => {
  const author = await enrolled("mentionk");
  const dotted = await enrolledAs("ravi.kumar");
  const hyphened = await enrolledAs("ravi-k_1");
  const short = await enrolledAs("ravi");

  await writeThread(author, "public", "Thanks @ravi.kumar. And @ravi-k_1!");
  assert.equal(await mentions(dotted.userId), 1);
  assert.equal(await mentions(hyphened.userId), 1);
  assert.equal(await mentions(short.userId), 0);

  // A sentence that ends, or goes on, right after the name.
  await writeThread(author, "public", "Thanks @ravi.");
  await writeThread(author, "public", "Ask @ravi-please");
  assert.equal(await mentions(short.userId), 2);

  // A member outside the course is not swapped for a shorter name in it.
  const outsider = await signedUpLearner(flow, "outsider");
  ok(await outsider.client.patch("/v1/auth/me", { username: "ravi.out" }));
  await writeThread(author, "public", "Not here: @ravi.out");
  assert.equal(await mentions(outsider.userId), 0);
  assert.equal(await mentions(short.userId), 2);
});

await test("unlisted and private posts notify nobody until they are public", async () => {
  const author = await enrolled("mentionc");
  const named = await enrolled("mentiond");
  const text = `Look @${named.learner.username}`;

  const note = await writeNote(author, "unlisted", text);
  const thread = await writeThread(author, "unlisted", text);
  for (let i = 0; i < 2; i += 1) {
    await changeNote(author, note, { visibility: "private" });
    await changeNote(author, note, { visibility: "unlisted" });
  }
  // A mention in an answer under a thread nobody lists, either.
  ok(
    await author.client.post(`/v1/threads/${thread}/replies`, {
      content: `And here @${named.learner.username}`,
    }),
    201,
  );
  assert.equal(await mentions(named.userId), 0);

  await changeNote(author, note, { visibility: "public" });
  assert.equal(await mentions(named.userId), 1);
  ok(
    await author.client.patch(`/v1/threads/${thread}`, {
      visibility: "public",
    }),
  );
  assert.equal(await mentions(named.userId), 2);
});

await test("a new mention in an edit, and an answer, still notify once", async () => {
  const author = await enrolled("mentione");
  const named = await enrolled("mentionf");
  const thread = await writeThread(author, "public", "A question");
  ok(
    await author.client.patch(`/v1/threads/${thread}`, {
      content: `A question for @${named.learner.username}`,
    }),
  );
  assert.equal(await mentions(named.userId), 1);

  const reply = ok<{ id: string }>(
    await named.client.post(`/v1/threads/${thread}/replies`, {
      content: "My answer",
    }),
    201,
  ).id;
  assert.equal(
    await queued("discussion.reply_created", author.userId),
    1,
    "the thread's author hears of the answer",
  );
  const answer = ok<{ id: string }>(
    await author.client.post(`/v1/threads/${thread}/replies`, {
      content: "Thanks",
      parentReplyId: reply,
    }),
    201,
  ).id;
  assert.equal(await mentions(named.userId), 2, "told of the answer to them");
  // Editing it tells them nothing more, by either notification.
  ok(
    await author.client.patch(`/v1/replies/${answer}`, {
      content: "Thanks a lot",
    }),
  );
  assert.equal(await mentions(named.userId), 2);
  assert.equal(await queued("discussion.reply_created", named.userId), 0);
});

await test("one author's mentions notify so many people an hour, no more", async () => {
  const author = await enrolled("mentiong");
  const named = await enrolled("mentionh");
  // Each a new post, so none is a repeat: 60 notify, the rest do not.
  await sql`delete from rate_limit_counters`.execute(flow.database);
  for (let i = 0; i < 65; i += 1) {
    if (i % 25 === 0) {
      // The limit on writing notes is not what is tested here.
      await sql`
        delete from rate_limit_counters where key like 'POST %'
      `.execute(flow.database);
    }
    await writeNote(author, "public", `Hi ${i} @${named.learner.username}`);
  }
  assert.equal(await mentions(named.userId), 60);

  // Others are not held back by it.
  const second = await enrolled("mentioni");
  await writeNote(second, "public", `Hi @${named.learner.username}`);
  assert.equal(await mentions(named.userId), 61);
});

await test("a suspension notifies when it begins, once a day for each course", async () => {
  const victim = await enrolled("suspended");
  const suspend = (courseId: string) =>
    admin.post(
      `/v1/courses/${courseId}/moderation/users/${victim.userId}/suspend`,
      {
        reason: "Spam",
        scope: "all",
        duration: { type: "temporary", durationHours: 1 },
      },
    );
  const told = () => queued("moderation.user_suspended", victim.userId);

  for (let i = 0; i < 5; i += 1) ok(await suspend(course.id), 201);
  assert.equal(await told(), 1);

  // Lifted and begun again the same day: the same course, no second email.
  ok(
    await admin.post(
      `/v1/courses/${course.id}/moderation/users/${victim.userId}/unsuspend`,
    ),
  );
  ok(await suspend(course.id), 201);
  assert.equal(await told(), 1);

  // Another course is another matter.
  const elsewhere = await createCourse(flow, { pricing: "free" });
  ok(await enrollForFree(victim.client, elsewhere));
  ok(await suspend(elsewhere.id), 201);
  assert.equal(await told(), 2);
});

await test("suspending has a limit an hour", async () => {
  await sql`delete from rate_limit_counters`.execute(flow.database);
  const url = `/v1/courses/${course.id}/moderation/users/${crypto.randomUUID()}/suspend`;
  let limited = 0;
  for (let i = 0; i < 61; i += 1) {
    const { status } = await admin.post(url, { reason: "Spam" });
    if (status === 429) limited += 1;
  }
  assert.equal(limited, 1);
});

await test("a note takes a handful of tags", async () => {
  const author = await enrolled("tagger");
  const note = (tags: string[]) =>
    author.client.post("/v1/notes", { ...where, content: "x", tags });
  ok(await note(Array.from({ length: 20 }, (_, i) => `tag ${i}`)), 201);
  assert.equal((await note(Array(21).fill("a"))).status, 400);
});

await test("an upload's text fields are few and short", async () => {
  const author = await enrolled("uploader");
  const cookie = [...author.client.cookies]
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  async function upload(url: string, fields: Array<[string, string]>) {
    const form = new FormData();
    for (const [name, value] of fields) form.append(name, value);
    form.append(
      "file",
      new File([Buffer.from("plain words")], "notes.txt", {
        type: "text/plain",
      }),
    );
    const request = new Request("http://flow.test", {
      method: "POST",
      body: form,
    });
    return flow.app.inject({
      method: "POST",
      url,
      headers: {
        cookie,
        "content-type": request.headers.get("content-type")!,
      },
      payload: Buffer.from(await request.arrayBuffer()),
    });
  }
  const context: Array<[string, string]> = [
    ["courseId", course.id],
    ["lessonId", lessonId],
    ["width", "10"],
    ["height", "10"],
  ];
  for (const url of ["/v1/attachments/upload", "/v1/discussion-uploads"]) {
    const normal = await upload(url, context);
    assert.notEqual(normal.statusCode, 413, normal.body);
    const many = await upload(
      url,
      Array.from({ length: 50 }, (_, i) => [`f${i}`, "x"] as [string, string]),
    );
    assert.equal(many.statusCode, 413, many.body);
  }
});

await flow.close();
