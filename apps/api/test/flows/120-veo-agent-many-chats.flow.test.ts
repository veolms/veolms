/**
 * A hundred learners write to Veo at the same moment and one of the two
 * servers goes away in the middle of it: everyone still gets one answer,
 * the AI is never asked by more than a dozen at once, and the rest of the
 * academy stays quick.
 */
import "./setup/veo-agent-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { VEO_AGENT_USER_ID } from "@veolms/database";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  openChat,
  pause,
  standInForJev,
  switchAiOn,
  write,
} from "./setup/flow-veo-agent.ts";

const CHATS = 100;
/** About what Jev takes. */
const READING_MS = 300;

const leaving = await startFlowApp();
const flow = await startFlowApp();
// Also when a check fails: a server left open keeps the run from ending.
test.after(() => Promise.all([leaving.close(), flow.close()]));
await switchAiOn(await signedInAdmin(flow));

let reading = 0;
let mostAtOnce = 0;
standInForJev(async () => {
  reading += 1;
  mostAtOnce = Math.max(mostAtOnce, reading);
  await pause(READING_MS);
  reading -= 1;
  return {
    intent: "support",
    complete: "clear",
    meaning: "real",
    support_kind: "problem",
    problem_category: "video",
  };
});

test("100 chats at once, and a server that stops: one answer each", async (t) => {
  const chats: Array<{
    client: Awaited<ReturnType<typeof signedUpLearner>>["client"];
    userId: string;
    room: string;
    app: typeof flow;
  }> = [];
  for (let start = 0; start < CHATS; start += 10) {
    chats.push(
      ...(await Promise.all(
        Array.from({ length: 10 }, async (_, index) => {
          const app = index % 2 ? flow : leaving;
          const { client, userId } = await signedUpLearner(
            app,
            `vm_${start + index}`,
          );
          return { client, userId, room: await openChat(client), app };
        }),
      )),
    );
  }
  const visitor = chats.find((chat) => chat.app === flow)!.client;
  // Only these chats: other files leave jobs, cards and tickets of their own.
  const rooms = chats.map((chat) => chat.room);
  const jobs = async () =>
    await flow.database
      .selectFrom("veo_agent_jobs")
      .select(["id", "room_id", "status"])
      .where("room_id", "in", rooms)
      .execute();

  await Promise.all(
    chats.map(({ client, room, app }, index) =>
      write(app, client, room, `The video in lesson ${index} keeps buffering`),
    ),
  );
  // Their other pages do not wait for Veo.
  const asked = performance.now();
  assert.equal((await visitor.get("/v1/support/tickets")).status, 200);
  const waited = performance.now() - asked;
  assert.ok(waited < 2_000, `another page took ${Math.round(waited)} ms`);

  // One server stops, and what was being read then is cut off half way.
  while ((await jobs()).filter((job) => job.status === "done").length < 20) {
    await pause(50);
  }
  const cut = await flow.database
    .updateTable("veo_agent_jobs")
    .set({
      lease_token: crypto.randomUUID(),
      lease_until: new Date(Date.now() - 1000),
    })
    .where("status", "=", "running")
    .where("room_id", "in", rooms)
    .returning("id")
    .execute();
  assert.ok(cut.length > 0, "nothing was being read when the server stopped");
  await leaving.close();

  const until = Date.now() + 60_000;
  while ((await jobs()).some((job) => job.status !== "done")) {
    assert.ok(Date.now() < until, "some messages were never read");
    await pause(100);
  }

  assert.equal((await jobs()).length, CHATS);
  assert.ok(mostAtOnce <= 12 + cut.length, `${mostAtOnce} at once`);
  const cards = await flow.database
    .selectFrom("veo_agent_proposals")
    .select(["room_id", "state", "message_seq"])
    .where("room_id", "in", rooms)
    .execute();
  assert.equal(cards.length, CHATS);
  assert.equal(new Set(cards.map((card) => card.room_id)).size, CHATS);
  assert.ok(cards.every((card) => card.state === "pending"));
  assert.ok(cards.every((card) => card.message_seq !== null));

  const messages = await flow.database
    .selectFrom("chat_messages")
    .select(["room_id", "sender_id", "body", "created_at"])
    .where("room_id", "in", rooms)
    .orderBy("seq")
    .execute();
  const took: number[] = [];
  for (const { room } of chats) {
    const own = messages.filter((message) => message.room_id === room);
    const written = own.find((one) => one.sender_id !== VEO_AGENT_USER_ID)!;
    const answers = own.filter(
      (one) =>
        one.sender_id === VEO_AGENT_USER_ID &&
        one.created_at >= written.created_at,
    );
    assert.equal(answers.length, 1, "one answer each");
    took.push(answers[0]!.created_at.getTime() - written.created_at.getTime());
  }
  took.sort((a, b) => a - b);
  t.diagnostic(
    `answered in: half ${took[50]} ms, 95% ${took[94]} ms, slowest ${took[99]} ms; at most ${mostAtOnce} read at once`,
  );
  // No ticket or task is made before anyone confirms.
  const tickets = await flow.database
    .selectFrom("support_tickets")
    .select("id")
    .where(
      "user_id",
      "in",
      chats.map((chat) => chat.userId),
    )
    .execute();
  assert.equal(tickets.length, 0);
});
