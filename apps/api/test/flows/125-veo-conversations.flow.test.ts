/**
 * The support team reads chats with Veo and answers in its place. Only what
 * a learner wrote after being told so, never a team member's own chat; one
 * colleague at a time, and Veo says nothing until the chat is handed back.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  VeoConversationResponse,
  VeoConversationsResponse,
} from "@veolms/contracts";
import { sql } from "kysely";

import { remindOfIdleTakeovers } from "../../src/modules/veo-agent/veo-agent.takeover-notices.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  agentSaid,
  cardFor,
  cardsOf,
  hears,
  ok,
  onCard,
  openChat,
  pause,
  screenshot,
  standInForJev,
  switchAiOn,
  withFileDownloads,
  write,
} from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
test.after(() => flow.close());
const admin = await signedInAdmin(flow);
await switchAiOn(admin);

/** Held while a test wants Jev to be slow. */
let slow: Promise<void> | null = null;
const jev = standInForJev(async () => {
  await slow;
  return {
    intent: "support",
    topic: "other",
    complete: "clear",
    meaning: "real",
    blocked: "none",
    follows: "new_subject",
    support_kind: "problem",
    problem_category: "video",
  };
});

const learner = await signedUpLearner(flow, "vc_learner");
const other = await signedUpLearner(flow, "vc_other");
const helper = await signedUpLearner(flow, "vc_helper");
const colleague = await signedUpLearner(flow, "vc_colleague");
for (const [id, name] of [
  [learner.userId, "Kavya Menon"],
  [helper.userId, "Asha Rao"],
  [colleague.userId, "Vikram Shah"],
] as const) {
  await flow.database
    .updateTable("users")
    .set({ display_name: name })
    .where("id", "=", id)
    .execute();
}
const roleId = crypto.randomUUID();
await flow.database
  .insertInto("roles")
  .values({ id: roleId, name: `support_${Date.now()}` })
  .execute();
for (const key of ["support.read", "support.manage"]) {
  const permission = await flow.database
    .selectFrom("permissions")
    .select("id")
    .where("permission_key", "=", key)
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("role_permissions")
    .values({ role_id: roleId, permission_id: permission.id, effect: "allow" })
    .execute();
}
await flow.database
  .insertInto("user_roles")
  .values(
    [helper, colleague].map(({ userId }) => ({
      user_id: userId,
      role_id: roleId,
    })),
  )
  .execute();

const PATH = "/v1/veo-agent/conversations";
const list = async (client: FlowClient, query = "") =>
  ok(await client.get<VeoConversationsResponse>(`${PATH}${query}`))
    .conversations;
const read = async (client: FlowClient, roomId: string) =>
  await client.get<VeoConversationResponse>(`${PATH}/${roomId}`);
const act = async (
  client: FlowClient,
  roomId: string,
  action: "take-over" | "hand-back",
) => await client.post<VeoConversationResponse>(`${PATH}/${roomId}/${action}`);
const answer = async (
  client: FlowClient,
  roomId: string,
  body: string,
  clientId = crypto.randomUUID(),
) =>
  await client.post<VeoConversationResponse>(`${PATH}/${roomId}/messages`, {
    clientId,
    body,
  });
const seeNotice = async (client: FlowClient) =>
  ok(await client.post("/v1/veo-agent/conversation", { noticeSeen: true }));
const infoOf = async (client: FlowClient) =>
  ok<{ noticeSeen: boolean | null; takenOver: { name: string } | null }>(
    await client.get("/v1/veo-agent"),
  );

const room = await openChat(learner.client);
const before = await write(
  flow,
  learner.client,
  room,
  "My private secret: the video player is broken",
  [screenshot("private.png")],
);
await cardFor(learner.client, room, before);

test("nothing is read before the learner is told, and never what came before", async () => {
  assert.equal((await infoOf(learner.client)).noticeSeen, false);
  assert.deepEqual(await list(helper.client), []);
  assert.equal((await read(helper.client, room)).status, 404);
  assert.equal((await act(helper.client, room, "take-over")).status, 404);

  await seeNotice(learner.client);
  assert.equal((await infoOf(learner.client)).noticeSeen, true);
  // Told, but nothing written since.
  assert.deepEqual(await list(helper.client), []);

  const seq = await write(
    flow,
    learner.client,
    room,
    "The video in lesson 4 stops after a minute",
    [screenshot("shared.png")],
  );
  await cardFor(learner.client, room, seq);
  // Told again on every visit: it stays where it was.
  await seeNotice(learner.client);

  const [chat] = await list(helper.client);
  assert.equal(chat?.roomId, room);
  assert.equal(chat.person.name, "Kavya Menon");
  const shown = ok(await read(helper.client, room));
  assert.equal(shown.olderBefore, null);
  assert.match(shown.messages[0]!.body, /lesson 4/);
  assert.equal(shown.messages[0]!.from, "person");
  assert.equal(shown.cards.length, 1);
  assert.doesNotMatch(JSON.stringify(shown), /secret|private/);
  assert.equal((await list(helper.client, "?q=secret")).length, 0);
  assert.equal((await list(helper.client, "?q=lesson%204")).length, 1);
  assert.equal((await list(helper.client, "?q=kavya")).length, 1);
  assert.equal((await list(helper.client, "?q=%25%25%25")).length, 0);
});

test("files open only from messages the team may read", async () => {
  const files = await flow.database
    .selectFrom("chat_uploads")
    .select(["id", "file_name"])
    .where("room_id", "=", room)
    .execute();
  const idOf = (name: string) =>
    files.find((file) => file.file_name === name)!.id;
  await withFileDownloads(
    () => screenshot("shared.png").bytes,
    async () => {
      const path = `${PATH}/${room}/files`;
      const shared = await helper.client.get(`${path}/${idOf("shared.png")}`);
      assert.equal(shared.status, 200);
      assert.equal(
        (await helper.client.get(`${path}/${idOf("private.png")}`)).status,
        404,
      );
      assert.equal(
        (await learner.client.get(`${path}/${idOf("shared.png")}`)).status,
        403,
      );
    },
  );
});

test("learners cannot read chats, and a team member's own chat stays theirs", async () => {
  assert.equal((await other.client.get(PATH)).status, 403);
  assert.equal((await read(other.client, room)).status, 403);
  assert.equal((await act(learner.client, room, "take-over")).status, 403);

  const own = await openChat(admin);
  await seeNotice(admin);
  assert.equal((await infoOf(admin)).noticeSeen, null);
  await write(flow, admin, own, "Task for me: call the bank");
  assert.equal((await read(helper.client, own)).status, 404);
  assert.ok((await list(helper.client)).every((chat) => chat.roomId !== own));
});

test("one colleague takes over, and Veo says nothing more", async () => {
  // Veo is in the middle of reading this one.
  let go = () => {};
  slow = new Promise((resolve) => (go = resolve));
  const asked = jev.length;
  await write(flow, learner.client, room, "Also the sound is gone in lesson 5");
  for (let wait = 0; jev.length === asked && wait < 100; wait += 1) {
    await pause(50);
  }
  assert.ok(jev.length > asked, "Veo began to read");

  const both = await Promise.all([
    act(helper.client, room, "take-over"),
    act(colleague.client, room, "take-over"),
  ]);
  assert.deepEqual(both.map((one) => one.status).sort(), [200, 409]);
  const [mine, theirs] =
    both[0].status === 200
      ? [helper.client, colleague.client]
      : [colleague.client, helper.client];
  const said = await agentSaid(learner.client, room);
  assert.match(said.at(-1)!, /from the team is here now/);
  go();
  slow = null;

  await write(flow, learner.client, room, "Are you there?");
  await pause(3_000);
  assert.deepEqual(await agentSaid(learner.client, room), said);
  assert.ok((await infoOf(learner.client)).takenOver?.name);

  // The draft from before waits; nothing is made of it now.
  const card = (await cardsOf(learner.client, room)).at(-1)!;
  for (const action of ["confirm", "cancel"]) {
    const refused = await onCard(learner.client, `${card.id}/${action}`);
    assert.equal(refused.status, 409);
    assert.equal(
      (refused.body.error as { code: string }).code,
      "VEO_TAKEN_OVER",
    );
  }

  assert.equal((await answer(theirs, room, "Hello")).status, 409);
  const id = crypto.randomUUID();
  ok(await answer(mine, room, "Which browser do you use?", id));
  const shown = ok(await answer(mine, room, "Which browser do you use?", id));
  const mineSaid = shown.messages.filter((one) => one.from === "team");
  assert.equal(mineSaid.length, 1);
  assert.ok(mineSaid[0]!.name);
  assert.match(
    (await agentSaid(learner.client, room)).at(-1)!,
    /^Message from .* team:\n\nWhich browser/,
  );
  assert.equal((await list(mine, "?state=mine")).length, 1);
  assert.equal((await list(theirs, "?state=mine")).length, 0);
  assert.equal((await list(theirs, "?state=taken")).length, 1);

  // Whoever answers hears of the learner's message; never what it said.
  const { payload } = await flow.database
    .selectFrom("outbox_events")
    .select("payload")
    .where("event_type", "=", "veo_agent.takeover")
    .executeTakeFirstOrThrow();
  assert.deepEqual(Object.keys(payload as object).sort(), [
    "learnerName",
    "reason",
    "roomId",
    "takenBy",
  ]);

  // A colleague cannot end it; an admin can.
  assert.equal((await act(theirs, room, "hand-back")).status, 403);
  ok(await act(admin, room, "hand-back"));
});

test("handed back, Veo answers new messages and not the ones it missed", async () => {
  const asked = jev.length;
  const count = (await agentSaid(learner.client, room)).length;
  await pause(2_500);
  assert.equal(jev.length, asked);
  assert.equal((await agentSaid(learner.client, room)).length, count);
  assert.equal((await infoOf(learner.client)).takenOver, null);

  // The draft from before is still good.
  const card = (await cardsOf(learner.client, room)).findLast(
    (one) => one.state === "pending",
  )!;
  assert.equal(
    ok(await onCard(learner.client, `${card.id}/cancel`)) !== null,
    true,
  );
  const seq = await write(
    flow,
    learner.client,
    room,
    "The quiz in lesson 9 does not open",
  );
  await cardFor(learner.client, room, seq);
});

test("a chat left waiting is brought up once, then to the admins", async () => {
  ok(await act(helper.client, room, "take-over"));
  const wait = async (minutes: number) =>
    await flow.database
      .updateTable("veo_agent_conversations")
      .set({
        last_staff_at: sql<Date>`date_trunc('second', now()) - ${minutes} * interval '1 minute'`,
      })
      .where("room_id", "=", room)
      .execute();
  const reminders = async () =>
    (
      await flow.database
        .selectFrom("outbox_events")
        .select("payload")
        .where("event_type", "=", "veo_agent.takeover")
        .orderBy("occurred_at")
        .execute()
    )
      .map((row) => (row.payload as { reason: string }).reason)
      .filter((reason) => reason !== "message");
  await remindOfIdleTakeovers(flow.database);
  assert.deepEqual(await reminders(), []);
  await wait(31);
  await remindOfIdleTakeovers(flow.database);
  await remindOfIdleTakeovers(flow.database);
  assert.deepEqual(await reminders(), ["idle"]);
  await wait(121);
  await remindOfIdleTakeovers(flow.database);
  assert.deepEqual(await reminders(), ["idle", "idle_admins"]);
  ok(await act(helper.client, room, "hand-back"));
});

test("a new learner's chat is read from its start", async () => {
  await seeNotice(other.client);
  const fresh = await openChat(other.client);
  const count = (await agentSaid(other.client, fresh)).length;
  assert.equal(count, 1);
  await write(flow, other.client, fresh, "The certificate page is blank");
  await hears(other.client, fresh, count, /./);
  const shown = ok(await read(admin, fresh));
  assert.equal(shown.messages[0]!.from, "veo");
  assert.match(shown.messages[1]!.body, /certificate/);
});
