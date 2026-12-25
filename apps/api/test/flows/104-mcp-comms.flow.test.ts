/**
 * An AI app reads team chats and the support queue for a staff person, and
 * nothing a learner wrote or is called ever reaches it.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { startMcp } from "./setup/flow-mcp.ts";
import { takeABreak } from "./setup/flow-tool-calls.ts";

const flow = await startFlowApp();
const { connected, close } = await startMcp(flow);
const boss = await connected("commsboss", "admin");
const mate = await connected("commsmate", "admin");
const teacher = await connected("commsteacher", "instructor");
type Who = typeof boss;
type Input = Record<string, unknown>;

function ok<T>(response: {
  status: number;
  body: { data?: T; error?: unknown };
}): T {
  assert.ok(
    response.status < 300,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

const course = await createCourse(flow, { title: "Chat course", price: 0 });
const meera = await signedUpLearner(flow, "meerachats");
const zubin = await signedUpLearner(flow, "zubinchats");
await enrollForFree(meera.client, course);
await flow.database
  .updateTable("users")
  .set({ display_name: "Meera Xylophone", phone_no: "+919812345672" })
  .where("id", "=", meera.userId)
  .execute();
await flow.database
  .updateTable("users")
  .set({ display_name: "Zubin Quicksand" })
  .where("id", "=", zubin.userId)
  .execute();
const { username, email } = await flow.database
  .selectFrom("users")
  .select(["username", "email"])
  .where("id", "=", meera.userId)
  .executeTakeFirstOrThrow();

const LEARNER_WORDS = "pineapple volcano";
const secrets = [
  "Xylophone",
  "Quicksand",
  "9812345672",
  LEARNER_WORDS,
  username,
  email!,
  meera.userId,
  zubin.userId,
];

let sent = 0;
const say = async (client: FlowClient, roomId: string, body: string) =>
  ok<{ message: { seq: number } }>(
    await client.post(`/v1/chat/rooms/${roomId}/messages`, {
      clientId: crypto.randomUUID(),
      body: `${body} (${(sent += 1)})`,
    }),
  ).message.seq;
const teamRoom = async (title: string, memberIds: string[]) =>
  ok<{ room: { id: string } }>(
    await boss.browser.post("/v1/chat/team-rooms", { title, memberIds }),
  ).room.id;

const staffRoomId = await teamRoom("Staff only", [mate.userId]);
const mixedRoomId = await teamRoom("Staff and a learner", [
  mate.userId,
  zubin.userId,
]);
await say(zubin.client, mixedRoomId, LEARNER_WORDS);

const courseRoomId = ok<{ room: { id: string } }>(
  await boss.browser.post(`/v1/chat/courses/${course.id}/room`),
).room.id;
ok(
  await boss.browser.patch(`/v1/chat/rooms/${courseRoomId}/settings`, {
    postingPolicy: "everyone",
  }),
);
const learnerSeq = await say(meera.client, courseRoomId, LEARNER_WORDS);
ok(
  await zubin.client.post("/v1/support/tickets", {
    kind: "problem",
    category: "video",
    content: `Zubin Quicksand here, ${LEARNER_WORDS}`,
  }),
);

function noLearner(text: string, where: string) {
  for (const secret of secrets)
    assert.ok(
      !text.toLowerCase().includes(secret.toLowerCase()),
      `${where} gives "${secret}" away: ${text}`,
    );
}
const read = async (who: Who, action: string, input: Input = {}) => {
  const answer = await who.act("comms_read", action, input);
  noLearner(JSON.stringify(answer), action);
  return answer.data as Input;
};
const refused = async (who: Who, action: string, input: Input) => {
  await takeABreak(flow, who.userId);
  const answer = await who.call("comms_read", { action, input });
  assert.equal(answer.isError, true, `${action}: ${answer.text}`);
  noLearner(answer.text, action);
  return answer.text;
};
interface Row {
  seq: number;
  staffName: string | null;
  text: string | null;
  hidden: string | null;
  replyToSeq: number | null;
}
const messagesOf = async (who: Who, input: Input) =>
  (await read(who, "team_messages", input)).messages as Row[];

await test("a staff chat is read, with learners' details taken out of it", async () => {
  await say(
    mate.browser,
    staffRoomId,
    `Please call @${username} on +91 98123 45672 or ${email}`,
  );
  const rows = await messagesOf(boss, { roomId: staffRoomId });
  assert.equal(rows.length, 1);
  const { text, staffName } = rows[0]!;
  assert.ok(staffName);
  assert.match(
    text!,
    /^Please call @L-[A-Z0-9]{6} on \[phone hidden\] or \[email hidden\]/u,
  );
});

await test("words are found by search, and older pages by number", async () => {
  const seq = await say(mate.browser, staffRoomId, "The lighthouse plan");
  const found = await messagesOf(boss, {
    roomId: staffRoomId,
    search: "lighthouse",
  });
  assert.deepEqual(
    found.map((one) => one.seq),
    [seq],
  );
  const older = await messagesOf(boss, { roomId: staffRoomId, before: seq });
  assert.ok(older.length > 0 && older.every((one) => one.seq < seq));
});

await test("a chat with a learner in it is refused, also a team group", async () => {
  for (const roomId of [courseRoomId, mixedRoomId])
    assert.match(
      await refused(boss, "team_messages", { roomId }),
      /everyone is staff/u,
    );
});

await test("a private chat is read only while the other person is staff", async () => {
  const roomId = ok<{ room: { id: string } }>(
    await boss.browser.post("/v1/chat/direct", { userId: mate.userId }),
  ).room.id;
  await say(boss.browser, roomId, "Between us two");
  assert.equal((await messagesOf(boss, { roomId })).length, 1);

  const withLearner = ok<{ room: { id: string } }>(
    await boss.browser.post("/v1/chat/direct", { userId: meera.userId }),
  ).room.id;
  await say(boss.browser, withLearner, "Hello from the team");
  assert.match(
    await refused(boss, "team_messages", { roomId: withLearner }),
    /everyone is staff/u,
  );
});

await test("a forwarded message and an answer to another chat bring no learner words", async () => {
  ok(
    await boss.browser.post("/v1/chat/forward", {
      fromRoomId: courseRoomId,
      seqs: [learnerSeq],
      toRoomIds: [staffRoomId],
    }),
  );
  const rows = await messagesOf(boss, { roomId: staffRoomId });
  const forwarded = rows.find((one) => one.hidden === "forwarded");
  assert.ok(forwarded, JSON.stringify(rows));
  assert.equal(forwarded.text, null);
});

await test("the chat list names staff, codes learners and quotes nobody", async () => {
  const { chats } = (await read(boss, "chats")) as { chats: Input[] };
  const by = (roomId: string) => chats.find((one) => one.roomId === roomId);
  assert.equal(by(staffRoomId)?.title, "Staff only");
  assert.ok(chats.some((one) => one.kind === "direct" && one.staffName));
  const learner = chats.find((one) => one.learnerId);
  assert.match(String(learner?.learnerId), /^L-[A-Z0-9]{6}$/u);
  assert.equal(learner?.staffName, null);
});

await test("the support queue comes without the learner or their words", async () => {
  const { tickets } = (await read(boss, "support_inbox", {
    kind: "problem",
  })) as { tickets: Input[] };
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0]!.category, "video");
  await read(boss, "support_stats");
  await read(boss, "support_team");
  await refused(teacher, "support_inbox", { kind: "problem" });
});

await test("reports and restrictions name nobody", async () => {
  ok(
    await boss.browser.post(
      `/v1/chat/rooms/${courseRoomId}/messages/${learnerSeq}/report`,
      { reason: "spam", details: `Meera Xylophone said ${LEARNER_WORDS}` },
    ),
  );
  const { reports } = (await read(boss, "chat_reports")) as {
    reports: Input[];
  };
  assert.equal(reports.length, 1);
  ok(
    await boss.browser.post("/v1/chat/restrictions", {
      userId: meera.userId,
      type: "mute",
      reason: "spam",
    }),
  );
  const { restrictions } = (await read(boss, "chat_restrictions")) as {
    restrictions: Input[];
  };
  assert.match(String(restrictions[0]?.learnerId), /^L-[A-Z0-9]{6}$/u);
  await read(boss, "moderation_reports", { courseId: course.id });
  await refused(teacher, "moderation_reports", { courseId: course.id });
});

await test("a person's notices and settings are read without their text", async () => {
  await read(boss, "notifications");
  const settings = await read(boss, "my_settings");
  assert.ok(settings.chat);
});

await close();
await flow.close();
