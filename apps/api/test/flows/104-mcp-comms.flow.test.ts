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

const course = await createCourse(flow, {
  title: "Chat course",
  pricing: "free",
});
const meera = await signedUpLearner(flow, "meerachats");
const zubin = await signedUpLearner(flow, "zubinchats");
await enrollForFree(meera.client, course);
await flow.database
  .updateTable("users")
  .set({ display_name: "Meera Xylophone", phone_no: "+919812345674" })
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
  "9812345674",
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
  // Nor does a search say that a hidden text holds these words.
  assert.deepEqual(
    await messagesOf(boss, { roomId: staffRoomId, search: "pineapple" }),
    [],
  );
});

await test("the chat list names staff, codes learners and quotes nobody", async () => {
  const { chats } = (await read(boss, "chats")) as { chats: Input[] };
  const by = (roomId: string) => chats.find((one) => one.roomId === roomId);
  assert.equal(by(staffRoomId)?.title, "Staff only");
  assert.ok(chats.some((one) => one.kind === "direct" && one.staffName));
  const learner = chats.find((one) => one.learnerCode);
  assert.match(String(learner?.learnerCode), /^L-[A-Z0-9]{6}$/u);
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
  // Other tests leave reports of their own rooms.
  assert.equal(reports.filter((one) => one.roomId === courseRoomId).length, 1);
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
  assert.match(String(restrictions[0]?.learnerCode), /^L-[A-Z0-9]{6}$/u);
  await read(boss, "moderation_reports", { courseId: course.id });
  await refused(teacher, "moderation_reports", { courseId: course.id });
});

await test("a person's notices and settings are read without their text", async () => {
  await read(boss, "notifications");
  const settings = await read(boss, "my_settings");
  assert.ok(settings.chat);
});

const change = async (action: string, input: Input, who = mate) => {
  const answer = await who.act("comms_change", action, input);
  noLearner(JSON.stringify(answer), action);
  return answer;
};
const cannot = async (action: string, input: Input, who = mate) => {
  await takeABreak(flow, who.userId);
  const answer = await who.call("comms_change", { action, input });
  assert.equal(answer.isError, true, `${action}: ${answer.text}`);
  noLearner(answer.text, action);
  return answer.text;
};
interface Page {
  summary: string;
  proofNeeded: boolean;
  changes: { field: string; before: unknown; after: unknown }[];
}
const asks = async (action: string, input: Input) => {
  const answer = await change(action, input);
  assert.equal(answer.status, "waiting_for_confirm", JSON.stringify(answer));
  const id = answer.confirmId as string;
  const page = ok<Page>(await mate.browser.get(`/v1/ai-actions/${id}`));
  return { id, page };
};
const click = async (id: string, proof = false) =>
  (
    await mate.browser.post<{ state: string }>(
      `/v1/ai-actions/${id}/confirm`,
      proof ? { proof: { kind: "code", code: mate.backupCodes.shift()! } } : {},
    )
  ).body.data?.state;

await test("a team message is posted once, however often the app tries, and never where learners read", async () => {
  const message = {
    roomId: staffRoomId,
    text: "Release at five",
    onceKey: crypto.randomUUID(),
  };
  await change("post_team_message", message);
  await change("post_team_message", message);
  const search = { roomId: staffRoomId, search: "Release at five" };
  const found = await messagesOf(boss, search);
  assert.equal(found.length, 1);
  const at = { roomId: staffRoomId, seq: found[0]!.seq };
  await change("edit_my_message", { ...at, text: "Release at five sharp" });
  await change("react", { ...at, emoji: "👍" });
  await change("pin", { ...at, pinned: true });
  const [now] = await messagesOf(boss, search);
  assert.equal(now!.text, "Release at five sharp");

  for (const roomId of [courseRoomId, mixedRoomId])
    assert.match(
      await cannot("post_team_message", { ...message, roomId }),
      /everyone is staff/u,
    );
  const { id, page } = await asks("delete_message", at);
  assert.equal(page.proofNeeded, true);
  assert.equal(await click(id, true), "done");
  assert.equal((await messagesOf(boss, search)).length, 0);
});

await test("a text the app saw with hidden details is not written over", async () => {
  const seq = await say(
    mate.browser,
    staffRoomId,
    `Money for @${username} is back`,
  );
  assert.match(
    await cannot("edit_my_message", {
      roomId: staffRoomId,
      seq,
      text: "Money for them is back",
    }),
    /HAS_HIDDEN_DETAILS/u,
  );
  // Nor does a search say whether a guess at the hidden part is right.
  assert.deepEqual(
    await messagesOf(boss, { roomId: staffRoomId, search: "Money for @" }),
    [],
  );
});

await test("a team group takes staff only", async () => {
  await change("team_group_add", { title: "Launch", staffIds: [boss.userId] });
  const { chats } = (await read(mate, "chats")) as { chats: Input[] };
  const roomId = chats.find((one) => one.title === "Launch")!.roomId as string;
  assert.match(
    await cannot("team_group_members", { roomId, add: [zubin.userId] }),
    /NOT_STAFF/u,
  );
  await change("team_group_members", { roomId, add: [teacher.userId] });
  await change("team_group_members", { roomId, remove: teacher.userId });
  assert.match(
    await cannot("team_group_members", {
      roomId: mixedRoomId,
      remove: zubin.userId,
    }),
    /NOT_STAFF/u,
  );
  await change("my_chat_state", { roomId, pinned: true });
  await asks("my_chat_state", { roomId, clear: true });
  const seq = await say(mate.browser, roomId, "The plan is ready");
  const sentOn = await change("forward_team_message", {
    roomId,
    seqs: [seq],
    toRoomIds: [staffRoomId],
  });
  assert.deepEqual(sentOn.results, [
    { roomId: staffRoomId, sent: 1, error: null },
  ]);
});

await test("learners get an announcement only after the click, word for word", async () => {
  const text = "The live class moves to Friday.";
  const { id, page } = await asks("post_course_announcement", {
    courseId: course.id,
    text,
  });
  assert.match(JSON.stringify(page.changes), /moves to Friday/u);
  const seen = async () =>
    JSON.stringify(
      (await meera.client.get(`/v1/chat/rooms/${courseRoomId}/messages`)).body,
    );
  assert.doesNotMatch(await seen(), /moves to Friday/u);
  assert.equal(await click(id), "done");
  assert.match(await seen(), /The live class moves to Friday\./u);

  const rules = await asks("group_settings", {
    roomId: courseRoomId,
    postingPolicy: "staff_only",
  });
  assert.equal(await click(rules.id), "done");
});

await test("a ticket: a note stays inside, and a reply is what the page shows", async () => {
  const ticket = async (content: string) =>
    ok<{ id: string }>(
      await meera.client.post("/v1/support/tickets", {
        kind: "problem",
        category: "video",
        content,
      }),
    ).id;
  const ticketId = await ticket(LEARNER_WORDS);
  const learnerSees = async () =>
    JSON.stringify(
      (await meera.client.get(`/v1/support/tickets/${ticketId}`)).body,
    );

  const note = await change("ticket_note", { ticketId, text: "Codec again" });
  await change("ticket_note_pin", {
    ticketId,
    messageId: note.messageId,
    pinned: true,
  });
  assert.match(
    await cannot("ticket_note", { ticketId, text: "Codec again" }),
    /ALREADY_THERE/u,
  );
  assert.doesNotMatch(await learnerSees(), /Codec again/u);

  // Who works on it is ours alone; the status the learner sees.
  await change("ticket_update", { ticketId, assigneeId: mate.userId });
  const reply = {
    ticketId,
    text: "Please reload the page.",
    status: "resolved",
  };
  const { id, page } = await asks("ticket_reply", reply);
  assert.match(page.summary, /Meera Xylophone/u);
  assert.match(JSON.stringify(page.changes), /Please reload the page\./u);
  assert.doesNotMatch(await learnerSees(), /reload the page/u);

  // The learner writes meanwhile: the answer may not fit any more.
  ok(
    await meera.client.post(`/v1/support/tickets/${ticketId}/messages`, {
      content: "It works now",
    }),
  );
  assert.notEqual(await click(id), "done");
  const again = await asks("ticket_reply", reply);
  assert.equal(await click(again.id), "done");
  assert.match(await learnerSees(), /Please reload the page\./u);

  const { messages } = (await read(mate, "open_ticket", { ticketId })) as {
    messages: { messageId: string; from: string; internal: boolean }[];
  };
  assert.ok(messages.some((one) => one.from === "learner"));
  const answer = messages.findLast((one) => one.from === "staff")!;
  const gone = await asks("ticket_delete_message", {
    ticketId,
    messageId: answer.messageId,
  });
  assert.equal(gone.page.proofNeeded, true);
  assert.equal(await click(gone.id, true), "done");
  const reopened = await asks("ticket_update", { ticketId, status: "open" });
  assert.equal(await click(reopened.id), "done");
});

await test("looking at a ticket for the app does not mark it read for the team", async () => {
  const unread = async () =>
    (
      (await read(boss, "support_inbox", { kind: "problem" })) as {
        tickets: { ticketId: string; unread: boolean }[];
      }
    ).tickets.filter((one) => one.unread).length;
  ok(
    await zubin.client.post("/v1/support/tickets", {
      kind: "problem",
      category: "other",
      content: LEARNER_WORDS,
    }),
  );
  const before = await unread();
  assert.ok(before > 0);
  const { tickets } = (await read(boss, "support_inbox", {
    kind: "problem",
  })) as { tickets: { ticketId: string }[] };
  for (const { ticketId } of tickets)
    await read(boss, "open_ticket", { ticketId });
  assert.equal(await unread(), before);
  // Neither does changing it for the app.
  await change("ticket_update", {
    ticketId: tickets[0]!.ticketId,
    priority: "high",
  });
  assert.equal(await unread(), before);
});

await test("reports, routing and the person's own settings are changed", async () => {
  const rude = await say(mate.browser, staffRoomId, "Something rude");
  ok(
    await boss.browser.post(
      `/v1/chat/rooms/${staffRoomId}/messages/${rude}/report`,
      { reason: "spam" },
    ),
  );
  const { reports } = (await read(boss, "chat_reports", {
    status: "open",
  })) as { reports: { reportId: string; roomId: string }[] };
  await change("report_handled", {
    reportId: reports.find((one) => one.roomId === staffRoomId)!.reportId,
    status: "dismissed",
  });
  await change("support_routing", {
    category: "video",
    staffIds: [mate.userId],
  });
  await change("edit_my_settings", {
    quietHours: {
      timezone: "Asia/Kolkata",
      startTime: "22:00",
      endTime: "07:00",
    },
  });
  const { quietHours } = await read(mate, "my_settings");
  assert.equal((quietHours as Input).startTime, "22:00");
  await change("notifications_read", {});
  assert.match(
    await cannot("moderation_report_status", {
      courseId: course.id,
      reportId: crypto.randomUUID(),
      status: "dismissed",
    }),
    /NOT_FOUND/u,
  );
  await cannot("support_routing", { category: "video", staffIds: [] }, teacher);
});

await close();
await flow.close();
