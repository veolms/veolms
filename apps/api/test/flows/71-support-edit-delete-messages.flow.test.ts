/**
 * Support replies edited and deleted by their author: who may, what the
 * learner then sees (the new words, or a removed-message placeholder with no
 * text and no files), and that nothing is sent when a reply is reworded.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const learner = await signedUpLearner(flow, "reporter");

// Two team members who can answer reports but are not admins.
const author = await signedUpLearner(flow, "author");
const other = await signedUpLearner(flow, "other");
const supportRoleId = crypto.randomUUID();
await flow.database
  .insertInto("roles")
  .values({ id: supportRoleId, name: `support_${Date.now()}` })
  .execute();
for (const key of ["support.read", "support.manage"]) {
  const permission = await flow.database
    .selectFrom("permissions")
    .select("id")
    .where("permission_key", "=", key)
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("role_permissions")
    .values({
      role_id: supportRoleId,
      permission_id: permission.id,
      effect: "allow",
    })
    .execute();
}
for (const member of [author, other]) {
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: member.userId, role_id: supportRoleId })
    .execute();
}

interface Detail {
  messages: {
    id: string;
    internal: boolean;
    content: string;
    editedAt: string | null;
    deletedAt: string | null;
    attachments: unknown[];
  }[];
}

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

function refused(
  response: { status: number; body: { error?: { code?: string } } },
  status: number,
  code: string,
) {
  assert.equal(response.status, status, JSON.stringify(response.body.error));
  assert.equal(response.body.error?.code, code);
}

const ticket = ok<{ id: string }>(
  await learner.client.post("/v1/support/tickets", {
    kind: "problem",
    category: "video",
    content: "The video lags",
  }),
  201,
);
const base = `/v1/support/tickets/${ticket.id}`;

async function postAsAuthor(content: string, internal = false) {
  const detail = ok<Detail>(
    await author.client.post(`${base}/messages`, { content, internal }),
    201,
  );
  return detail.messages.findLast((message) => message.internal === internal)!;
}

const find = (detail: Detail, id: string) =>
  detail.messages.find((message) => message.id === id);

test.after(async () => {
  await flow.close();
});

test("the author edits a reply and a note; the learner sees the new reply and nothing is sent", async () => {
  const reply = await postAsAuthor("Which speed were you on?");
  const note = await postAsAuthor("Looks like the CDN", true);
  const outboxBefore = await flow.database
    .selectFrom("outbox_events")
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .executeTakeFirstOrThrow();
  const mailBefore = flow.email.sent.length;

  ok(
    await author.client.patch(`${base}/messages/${reply.id}`, {
      content: "Which playback speed were you on?",
    }),
  );
  const asLearner = ok<Detail>(await learner.client.get(base));
  const seen = find(asLearner, reply.id);
  assert.equal(seen?.content, "Which playback speed were you on?");
  assert.ok(seen?.editedAt);

  const edited = ok<Detail>(
    await author.client.patch(`${base}/messages/${note.id}`, {
      content: "Looks like the CDN edge",
    }),
  );
  assert.equal(find(edited, note.id)?.content, "Looks like the CDN edge");

  const outboxAfter = await flow.database
    .selectFrom("outbox_events")
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .executeTakeFirstOrThrow();
  assert.equal(outboxAfter.n, outboxBefore.n);
  assert.equal(flow.email.sent.length, mailBefore);
});

test("only the author may edit a reply; the learner may not touch it", async () => {
  const reply = await postAsAuthor("Please try another browser");
  const path = `${base}/messages/${reply.id}`;
  refused(
    await other.client.patch(path, { content: "Hacked" }),
    403,
    "FORBIDDEN",
  );
  refused(await other.client.delete(path), 403, "FORBIDDEN");
  // An admin may not rewrite words sent under someone else's name.
  refused(await admin.patch(path, { content: "Hacked" }), 403, "FORBIDDEN");
  refused(
    await learner.client.patch(path, { content: "Hacked" }),
    403,
    "PERMISSION_DENIED",
  );
  refused(await learner.client.delete(path), 403, "PERMISSION_DENIED");
  const asLearner = ok<Detail>(await learner.client.get(base));
  assert.equal(
    find(asLearner, reply.id)?.content,
    "Please try another browser",
  );
});

test("a deleted reply stays as a placeholder with no text or files, and cannot be edited", async () => {
  const reply = await postAsAuthor("Sorry, wrong ticket");
  const path = `${base}/messages/${reply.id}`;
  const afterAuthor = ok<Detail>(await author.client.delete(path));
  const tombstone = find(afterAuthor, reply.id);
  assert.ok(tombstone?.deletedAt);
  assert.equal(tombstone?.content, "");
  assert.deepEqual(tombstone?.attachments, []);

  const asLearner = find(ok<Detail>(await learner.client.get(base)), reply.id);
  assert.ok(asLearner?.deletedAt);
  assert.equal(asLearner?.content, "");
  assert.deepEqual(asLearner?.attachments, []);

  refused(
    await author.client.patch(path, { content: "Back again" }),
    404,
    "SUPPORT_NOTE_NOT_FOUND",
  );
  refused(await author.client.delete(path), 404, "SUPPORT_NOTE_NOT_FOUND");
});

test("an admin may delete another member's reply; a deleted note is hidden", async () => {
  const reply = await postAsAuthor("Reply the admin removes");
  const afterAdmin = ok<Detail>(
    await admin.delete(`${base}/messages/${reply.id}`),
  );
  assert.ok(find(afterAdmin, reply.id)?.deletedAt);

  const note = await postAsAuthor("Note to remove", true);
  const afterNote = ok<Detail>(
    await author.client.delete(`${base}/messages/${note.id}`),
  );
  assert.equal(find(afterNote, note.id), undefined);
});

test("the learner's own message is not found through these routes", async () => {
  const posted = ok<Detail>(
    await learner.client.post(`${base}/messages`, { content: "Still lagging" }),
    201,
  );
  const own = posted.messages.findLast((message) => !message.internal)!;
  refused(
    await author.client.patch(`${base}/messages/${own.id}`, { content: "x" }),
    404,
    "SUPPORT_NOTE_NOT_FOUND",
  );
  refused(
    await author.client.delete(`${base}/messages/${own.id}`),
    404,
    "SUPPORT_NOTE_NOT_FOUND",
  );
});
