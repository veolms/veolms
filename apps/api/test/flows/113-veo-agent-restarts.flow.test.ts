/**
 * No message to Veo is lost or answered twice, whatever happens to the
 * server reading it: the message is saved with the job to read it, one
 * server at a time reads a chat, in order, and another goes on with what a
 * stopped one left behind. Two servers run here, on one database.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { sql } from "kysely";

import { checkVeoAgentHealth } from "../../src/modules/veo-agent/veo-agent.worker.ts";
import { getChatRuntime } from "../../src/modules/chat/shared/chat.runtime.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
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
  write,
} from "./setup/flow-veo-agent.ts";

const other = await startFlowApp();
const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await switchAiOn(admin);

const jev = standInForJev((words) => ({
  intent: /^task/i.test(words) ? "task" : "support",
  complete: "clear",
  meaning: "real",
  blocked: "none",
  support_kind: "problem",
  problem_category: "video",
}));

const jobsOf = async (roomId: string) =>
  await flow.database
    .selectFrom("veo_agent_jobs")
    .selectAll()
    .where("room_id", "=", roomId)
    .orderBy("source_seq")
    .execute();

async function finished(roomId: string, count = 1) {
  for (let wait = 0; wait < 100; wait += 1) {
    const jobs = await jobsOf(roomId);
    if (
      jobs.length === count &&
      jobs.every((job) => job.status === "done" || job.status === "failed")
    ) {
      return jobs;
    }
    await pause(100);
  }
  assert.fail("the messages were not all read");
}

/** The job as a server that was cut off in the middle of it leaves it. */
const cutOff = async (
  id: string,
  left: { answered: boolean; tries?: number },
) =>
  await flow.database
    .updateTable("veo_agent_jobs")
    .set({
      status: "running",
      attempts: left.tries ?? 1,
      lease_token: crypto.randomUUID(),
      lease_until: new Date(Date.now() - 1000),
      finished_at: null,
      ...(left.answered ? {} : { answered_at: null }),
    })
    .where("id", "=", id)
    .execute();

test("a message and its job are saved together, once", async () => {
  const { client } = await signedUpLearner(flow, "vr_once");
  const room = await openChat(client);
  const body = {
    clientId: crypto.randomUUID(),
    body: "The video in lesson 3 keeps buffering",
    attachmentIds: [],
  };
  const path = `/v1/chat/rooms/${room}/messages`;

  const { directMessageSaving } = getChatRuntime(flow.app, flow.database);
  const failing = () => Promise.reject(new Error("the job was not saved"));
  directMessageSaving.push(failing);
  try {
    assert.equal((await client.post(path, body)).status, 500);
  } finally {
    directMessageSaving.splice(directMessageSaving.indexOf(failing), 1);
  }
  assert.equal((await jobsOf(room)).length, 0);

  assert.equal((await client.post(path, body)).status, 201);
  await client.post(path, body);
  await finished(room);
  assert.equal((await cardsOf(client, room)).length, 1);
});

test("two servers answer every message once, each chat's in order", async () => {
  const chats = await Promise.all(
    Array.from({ length: 8 }, async (_, index) => {
      const { client } = await signedUpLearner(
        index % 2 ? flow : other,
        `vr_many_${index}`,
      );
      return { client, room: await openChat(client) };
    }),
  );
  await Promise.all(
    chats.map(async ({ client, room }, index) => {
      for (const lesson of [1, 2, 3]) {
        await write(
          index % 2 ? flow : other,
          client,
          room,
          // Long enough not to be read together with the next one.
          `The video in lesson ${lesson} keeps buffering. ${"It stops and starts again. ".repeat(12)}`,
        );
      }
    }),
  );
  for (const { client, room } of chats) {
    const jobs = await finished(room, 3);
    assert.deepEqual(
      jobs.map((job) => job.status),
      ["done", "done", "done"],
    );
    const cards = await cardsOf(client, room);
    assert.equal(cards.length, 3);
    const shownIn = [...cards]
      .sort((a, b) => a.sourceSeq - b.sourceSeq)
      .map((card) => card.messageSeq);
    assert.deepEqual(
      shownIn,
      [...shownIn].sort((a, b) => a! - b!),
    );
  }
});

test("a message a stopped server was reading is read by another", async () => {
  const { client } = await signedUpLearner(flow, "vr_reading");
  const room = await openChat(client);
  const seq = await write(
    flow,
    client,
    room,
    "The video in lesson 3 keeps buffering",
  );
  const [job] = await finished(room);
  await flow.database
    .deleteFrom("veo_agent_proposals")
    .where("room_id", "=", room)
    .execute();
  await cutOff(job!.id, { answered: false });
  const card = await cardFor(client, room, seq);
  assert.equal(card.state, "pending");
  assert.equal((await finished(room))[0]!.status, "done");
});

test("an answer that was saved but not yet written is written once", async () => {
  const { client } = await signedUpLearner(flow, "vr_writing");
  const room = await openChat(client);
  const seq = await write(
    flow,
    client,
    room,
    "The video in lesson 3 keeps buffering",
  );
  const before = await cardFor(client, room, seq);
  const [job] = await finished(room);
  const said = (await agentSaid(client, room)).length;
  const asked = jev.length;
  // Its chat message was sent, but the server stopped before noting which.
  await flow.database
    .updateTable("veo_agent_proposals")
    .set({ message_seq: null })
    .where("id", "=", before.id)
    .execute();
  await cutOff(job!.id, { answered: true });
  const after = await cardFor(client, room, seq);
  assert.equal(after.id, before.id);
  assert.equal(after.messageSeq, before.messageSeq);
  await finished(room);
  assert.equal((await agentSaid(client, room)).length, said);
  assert.equal(jev.length, asked);
});

test("a message that fails every time is not tried for ever, and they are told", async () => {
  const { client } = await signedUpLearner(flow, "vr_failing");
  const room = await openChat(client);
  await write(flow, client, room, "The video in lesson 3 keeps buffering");
  const [job] = await finished(room);
  const said = (await agentSaid(client, room)).length;
  await cutOff(job!.id, { answered: false, tries: 3 });
  await hears(client, room, said, /couldn't read that.*\/support\/new/s);
  const [failed] = await finished(room);
  assert.equal(failed!.status, "failed");
  // The chat goes on.
  const seq = await write(flow, client, room, "Lesson 4 is buffering as well");
  await cardFor(client, room, seq);
});

test("a failure right after a task is made leaves none; trying again makes one", async () => {
  const room = await openChat(admin);
  const title = "Rewrite the restart guide";
  for (const files of [[], [screenshot()]]) {
    const card = await cardFor(
      admin,
      room,
      await write(flow, admin, room, `Task for me: ${title}`, files),
    );
    assert.equal(card.kind, "task");
    const tasks = async () =>
      await flow.database
        .selectFrom("tasks")
        .select(["id", "title"])
        .where("title", "ilike", `%${title}%`)
        .execute();
    const before = (await tasks()).length;
    await sql`
      create function flow_refuse_confirm() returns trigger language plpgsql as
      $fn$ begin raise exception 'the card cannot be saved'; end $fn$
    `.execute(flow.database);
    await sql`
      create trigger flow_refuse_confirm before update on veo_agent_proposals
      for each row when (new.state = 'confirmed')
      execute function flow_refuse_confirm()
    `.execute(flow.database);
    try {
      const failed = await onCard(admin, `${card.id}/confirm`);
      assert.equal(failed.status, 500);
      assert.equal((await tasks()).length, before);
    } finally {
      await sql`drop function flow_refuse_confirm() cascade`.execute(
        flow.database,
      );
    }
    ok(await onCard(admin, `${card.id}/confirm`));
    ok(await onCard(admin, `${card.id}/confirm`));
    assert.equal((await tasks()).length, before + 1);
  }
});

test("admins hear of it once when more than 5% of the messages fail", async () => {
  const { client, userId } = await signedUpLearner(flow, "vr_alert");
  const room = await openChat(client);
  await flow.database.deleteFrom("veo_agent_jobs").execute();
  const read = async (from: number, count: number, errorCode: string | null) =>
    await flow.database
      .insertInto("veo_agent_jobs")
      .values(
        Array.from({ length: count }, (_, index) => ({
          room_id: room,
          user_id: userId,
          source_seq: from + index,
          status: "done" as const,
          error_code: errorCode,
          finished_at: new Date(),
        })),
      )
      .execute();
  await read(1000, 19, null);
  await read(1100, 1, "AI_NETWORK");
  // Their own limit is no fault of the AI.
  await read(1200, 5, "AI_PERSON_LIMIT");
  await flow.database
    .deleteFrom("veo_agent_jobs")
    .where("source_seq", "in", ["1000", "1001", "1002", "1003", "1004"])
    .execute();
  assert.equal(await checkVeoAgentHealth(flow.database), false);

  await read(1300, 1, "AI_NETWORK");
  const now = new Date();
  assert.deepEqual(
    (
      await Promise.all([
        checkVeoAgentHealth(flow.database, now),
        checkVeoAgentHealth(other.database, now),
      ])
    ).sort(),
    [false, true],
  );
});

test.after(async () => {
  await other.close();
  await flow.close();
});
