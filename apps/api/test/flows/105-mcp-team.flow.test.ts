/**
 * An AI app helps staff with tasks, the team and workshops. Learners' names
 * and words stay out of it, and roles, invites and money wait for the
 * person's click with a fresh code.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { startMcp } from "./setup/flow-mcp.ts";
import { takeABreak } from "./setup/flow-tool-calls.ts";

const flow = await startFlowApp();
const { connected, close } = await startMcp(flow);
const boss = await connected("teamboss", "admin");
const mate = await connected("teammate", "admin");
const teacher = await connected("teamteacher", "instructor");
type Who = typeof boss;
/** Who asks and clicks: each person has ten codes. */
let asker = mate;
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
  title: "Team course",
  pricing: "free",
});
const meera = await signedUpLearner(flow, "meerateam");
await enrollForFree(meera.client, course);
await flow.database
  .updateTable("users")
  .set({ display_name: "Meera Xylophone" })
  .where("id", "=", meera.userId)
  .execute();
const { username, email } = await flow.database
  .selectFrom("users")
  .select(["username", "email"])
  .where("id", "=", meera.userId)
  .executeTakeFirstOrThrow();

const LEARNER_WORDS = "pineapple volcano";
const JOIN_URL = "https://zoom.us/j/5550001112";
const secrets = [
  "Xylophone",
  LEARNER_WORDS,
  username,
  email!,
  meera.userId,
  JOIN_URL,
  "s3cretpass",
  boss.learner.email,
  teacher.learner.email,
];
function noSecret(text: string, where: string) {
  for (const secret of secrets)
    assert.ok(
      !text.toLowerCase().includes(secret.toLowerCase()),
      `${where} gives "${secret}" away: ${text}`,
    );
}
const through =
  (door: string) =>
  async (who: Who, action: string, input: Input = {}) => {
    const answer = await who.act(door, action, input);
    noSecret(JSON.stringify(answer), action);
    return answer;
  };
const read = async (who: Who, action: string, input: Input = {}) =>
  (await through("team_read")(who, action, input)).data as Input;
const change = async (action: string, input: Input, who = asker) =>
  await through("team_change")(who, action, input);
const cannot = async (
  action: string,
  input: Input,
  who = asker,
  door = "team_change",
) => {
  await takeABreak(flow, who.userId);
  const answer = await who.call(door, { action, input });
  assert.equal(answer.isError, true, `${action}: ${answer.text}`);
  noSecret(answer.text, action);
  return answer.text;
};
interface Page {
  summary: string;
  warning?: string | null;
  proofNeeded: boolean;
  changes: { field: string; before: unknown; after: unknown }[];
}
const asks = async (action: string, input: Input) => {
  const answer = await change(action, input);
  assert.equal(answer.status, "waiting_for_confirm", JSON.stringify(answer));
  const id = answer.confirmId as string;
  const page = ok<Page>(await asker.browser.get(`/v1/ai-actions/${id}`));
  const line = (field: string) =>
    page.changes.find((one) => one.field === field);
  return { id, page, line, text: JSON.stringify(page) };
};
const click = async (id: string, proof = false) =>
  (
    await asker.browser.post<{ state: string }>(
      `/v1/ai-actions/${id}/confirm`,
      proof
        ? { proof: { kind: "code", code: asker.backupCodes.shift()! } }
        : {},
    )
  ).body.data?.state;
/** A click without a code does nothing; with one it is done. */
const clickWithProof = async (asked: { id: string; page: Page }) => {
  assert.equal(asked.page.proofNeeded, true);
  assert.notEqual(await click(asked.id), "done");
  assert.equal(await click(asked.id, true), "done");
};

const courseRoomId = ok<{ room: { id: string } }>(
  await boss.browser.post(`/v1/chat/courses/${course.id}/room`),
).room.id;
ok(
  await boss.browser.patch(`/v1/chat/rooms/${courseRoomId}/settings`, {
    postingPolicy: "everyone",
  }),
);
const learnerSeq = ok<{ message: { seq: number } }>(
  await meera.client.post(`/v1/chat/rooms/${courseRoomId}/messages`, {
    clientId: crypto.randomUUID(),
    body: LEARNER_WORDS,
  }),
).message.seq;

const codeOf = async (who: Who) =>
  (
    (await who.act("learners_read", "find", { who: email! })).data as {
      learnerCode: string;
    }
  ).learnerCode;

const DAY = 86_400_000;
const at = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString().replace(/\.\d+/u, ".000");
const classOn = (days: number) => ({
  startsAt: at(days),
  endsAt: new Date(new Date(at(days)).getTime() + 3_600_000).toISOString(),
  timeZone: "Asia/Kolkata",
});

await test("a task goes from made to done; a delete waits for a code", async () => {
  const { taskId } = await change("task_add", {
    title: "Record lesson 4",
    description: "Use the new microphone",
    assigneeId: mate.userId,
    priority: "high",
  });
  await change("task_edit", { taskId, status: "doing" });
  await change("task_edit", { taskId, category: "content" });
  const { commentId } = await change("task_comment", {
    taskId,
    text: "Half done",
  });
  assert.match(
    await cannot("task_comment", { taskId, text: "Half done" }),
    /ALREADY_THERE/u,
  );
  await change("task_comment_edit", { taskId, commentId, text: "Done" });
  const task = await read(mate, "open_task", { taskId });
  assert.equal(task.title, "Record lesson 4");
  assert.equal(task.status, "doing");
  assert.equal(task.category, "content");
  assert.equal(task.description, "Use the new microphone");
  assert.deepEqual(
    (task.comments as Input[]).map((one) => one.text),
    ["Done"],
  );
  const { tasks } = await read(mate, "tasks", { status: "open" });
  assert.equal((tasks as Input[]).length, 1);
  await change("task_forward", { taskId, assigneeId: teacher.userId });
  await read(boss, "task_stats", { scope: "team" });
  await read(boss, "task_people");
  await clickWithProof(
    await asks("task_comment_delete", { taskId, commentId }),
  );
  await clickWithProof(await asks("task_delete", { taskId }));
  assert.match(
    await cannot("open_task", { taskId }, mate, "team_read"),
    /NOT_FOUND/u,
  );
});

await test("a task made from a learner's message shows none of their words, and cannot be found by them", async () => {
  const { task } = ok<{ task: { id: string } }>(
    await boss.browser.post("/v1/tasks/from-message", {
      roomId: courseRoomId,
      seq: learnerSeq,
      title: `Answer: ${LEARNER_WORDS}`,
      assigneeId: boss.userId,
    }),
  );
  const { tasks } = (await read(boss, "tasks")) as { tasks: Input[] };
  const row = tasks.find((one) => one.taskId === task.id)!;
  assert.equal(row.title, null);
  assert.equal(row.hidden, true);
  const opened = await read(boss, "open_task", { taskId: task.id });
  assert.equal(opened.description, null);
  const found = await read(boss, "tasks", { search: "pineapple" });
  assert.deepEqual(found.tasks, []);
  // What the app cannot read it must not write over.
  assert.match(
    await cannot("task_edit", { taskId: task.id, description: "New" }, boss),
    /HAS_HIDDEN_DETAILS/u,
  );
  await change("task_edit", { taskId: task.id, status: "done" }, boss);
  assert.match(
    await cannot("task_from_message", {
      roomId: courseRoomId,
      seq: learnerSeq,
    }),
    /everyone is staff/u,
  );
});

await test("a learner's words stay hidden when they are forwarded, or stand in a task's card", async () => {
  const { room } = ok<{ room: { id: string } }>(
    await mate.browser.post("/v1/chat/team-rooms", {
      title: "Task talk",
      memberIds: [boss.userId, teacher.userId],
    }),
  );
  ok(
    await boss.browser.post("/v1/chat/forward", {
      fromRoomId: courseRoomId,
      seqs: [learnerSeq],
      toRoomIds: [room.id],
    }),
  );
  const { messages } = (
    await through("comms_read")(mate, "team_messages", { roomId: room.id })
  ).data as { messages: { seq: number; hidden: string | null }[] };
  const { seq } = messages.find((one) => one.hidden === "forwarded")!;
  assert.match(
    await cannot("task_from_message", { roomId: room.id, seq }),
    /HAS_HIDDEN_DETAILS/u,
  );
  // Made by the person in our own app: its words are hidden all the same.
  const { task } = ok<{ task: { id: string } }>(
    await mate.browser.post("/v1/tasks/from-message", {
      roomId: room.id,
      seq,
      assigneeId: mate.userId,
    }),
  );
  const opened = await read(mate, "open_task", { taskId: task.id });
  assert.equal(opened.hidden, true);
  assert.equal(opened.description, null);

  // The card that forwarding it writes in the two people's chat.
  await change("task_forward", { taskId: task.id, assigneeId: teacher.userId });
  const { chats } = (await through("comms_read")(mate, "chats")).data as {
    chats: { roomId: string; staffId: string | null }[];
  };
  const card = await through("comms_read")(mate, "team_messages", {
    roomId: chats.find((one) => one.staffId === teacher.userId)!.roomId,
  });
  assert.match(JSON.stringify(card), /forwarded to you/u);
});

await test("a task text with a hidden detail is not written over", async () => {
  const { task } = ok<{ task: { id: string } }>(
    await mate.browser.post("/v1/tasks", {
      title: "Call back",
      description: `Write to ${email!}`,
    }),
  );
  assert.match(
    await cannot("task_edit", {
      taskId: task.id,
      description: "Write to them",
    }),
    /HAS_HIDDEN_DETAILS/u,
  );
});

await test("the team is read with masked emails, by an admin only", async () => {
  const { members } = (await read(boss, "members")) as { members: Input[] };
  const row = members.find((one) => one.staffId === teacher.userId)!;
  assert.ok(row.staffName);
  assert.match(row.emailHint as string, /\*/u);
  const { roles } = (await read(boss, "roles")) as { roles: Input[] };
  assert.ok(roles.some((one) => one.roleId === SYSTEM_ROLES.instructor.id));
  for (const action of ["members", "roles", "invitations"])
    assert.match(await cannot(action, {}, teacher, "team_read"), /^FORBIDDEN/u);
});

await test("a role: the page names each right that comes and goes, and nothing happens without a code", async () => {
  const roleNow = async () =>
    ((await read(boss, "roles")).roles as Input[]).find(
      (one) => one.roleName === "Helper desk",
    );
  await clickWithProof(
    await asks("role_add", {
      roleName: "Helper desk",
      permissions: ["support.read"],
    }),
  );
  // One right brings another: the page names both.
  const wider = await asks("role_add", {
    roleName: "Desk lead",
    permissions: ["support.manage"],
  });
  assert.deepEqual(wider.line("permissions")?.after, [
    "support.manage",
    "support.read",
  ]);
  assert.match(
    await cannot("role_edit", {
      roleId: SYSTEM_ROLES.instructor.id,
      roleName: "Coach",
    }),
    /BUILT_IN_ROLE/u,
  );
  const { roleId } = (await roleNow())!;
  const edit = await asks("role_edit", {
    roleId,
    permissions: ["support.read", "support.manage"],
  });
  assert.deepEqual(edit.line("added")?.after, ["support.manage"]);
  await clickWithProof(edit);
  assert.deepEqual((await roleNow())!.permissions, [
    "support.manage",
    "support.read",
  ]);

  const members = async () =>
    (
      (await read(boss, "members")).members as {
        staffId: string;
        roles: { roleName: string }[];
      }[]
    )
      .find((one) => one.staffId === teacher.userId)
      ?.roles.map((one) => one.roleName);
  const given = await asks("member_roles", {
    staffId: teacher.userId,
    roleIds: [roleId, SYSTEM_ROLES.instructor.id],
  });
  assert.match(given.text, /Helper desk/u);
  assert.match(given.text, /support\.manage/u);
  await clickWithProof(given);
  assert.ok((await members())!.includes("Helper desk"));
  await clickWithProof(
    await asks("member_roles", {
      staffId: teacher.userId,
      roleIds: [SYSTEM_ROLES.instructor.id],
    }),
  );
  await clickWithProof(await asks("role_delete", { roleId }));
  assert.equal(await roleNow(), undefined);

  // Learners see the badge in the course chats.
  const badge = await asks("member_title", {
    staffId: teacher.userId,
    title: "Coach",
  });
  assert.equal(badge.line("badge")?.after, "Coach");
  assert.equal(await click(badge.id), "done");
  // A learner's id is no member: nobody is put on the team this way.
  assert.match(
    await cannot("member_roles", {
      staffId: meera.userId,
      roleIds: [SYSTEM_ROLES.admin.id],
    }),
    /NOT_ON_TEAM/u,
  );
});

// Twenty clicks a minute, too.
asker = boss;
await test("an invite shows the whole email on our page only, and each change to it needs a code", async () => {
  const asked = await asks("invite", {
    emails: ["new.person@example.com"],
    roleIds: [SYSTEM_ROLES.instructor.id],
  });
  assert.match(asked.text, /new\.person@example\.com/u);
  assert.match(asked.text, /already has an account/u);
  await clickWithProof(asked);
  const { invitations } = (await read(boss, "invitations", {
    status: "pending",
  })) as { invitations: Input[] };
  assert.equal(invitations.length, 1);
  assert.match(invitations[0]!.emailHint as string, /\*/u);
  const { invitationId } = invitations[0]!;
  const roles = await asks("invite_roles", {
    invitationId,
    roleIds: [SYSTEM_ROLES.course_manager.id],
  });
  assert.match(roles.text, /new\.person@example\.com/u);
  await clickWithProof(roles);
  const again = await asks("invite_resend", { invitationId });
  assert.equal(again.page.proofNeeded, false);
  assert.match(again.text, /old link/u);
  assert.equal(again.line("roles"), undefined);
  await clickWithProof(await asks("invite_revoke", { invitationId }));
});

asker = await connected("teamsecond", "admin");
const secondCode = await codeOf(asker);

await test("a workshop: a draft is changed at once and keeps its join link; learners' part waits", async () => {
  const { id: workshopId } = await change("workshop_add", {
    title: "Timers in depth",
    summary: "Two hours on timers",
    sessions: [{ ...classOn(5), joinUrl: JOIN_URL, passcode: "s3cretpass" }],
  });
  const opened = await read(asker, "open_workshop", { workshopId });
  const [session] = opened.sessions as Input[];
  assert.equal(session!.hasJoinLink, true);
  const books = [{ title: "Slides", url: "https://example.com/slides" }];
  await change("workshop_edit", { workshopId, resources: books });
  assert.deepEqual(
    (await read(asker, "open_workshop", { workshopId })).resources,
    books,
  );
  const moved = { sessionId: session!.sessionId, ...classOn(6) };
  await change("workshop_edit", { workshopId, sessions: [moved] });
  const stored = async () =>
    ok<{ sessions: { joinUrl: string; passcode: string; startsAt: string }[] }>(
      await asker.browser.get(`/v1/workshops/admin/${workshopId as string}`),
    ).sessions[0]!;
  assert.equal((await stored()).joinUrl, JOIN_URL);
  assert.equal((await stored()).passcode, "s3cretpass");
  assert.equal((await stored()).startsAt, moved.startsAt);

  const check = await read(asker, "publish_check", { workshopId });
  assert.equal(check.canPublish, true);
  const live = await asks("workshop_publish", { workshopId });
  assert.match(live.text, /every learner/iu);
  // The links an app put into the draft without a click are shown before it.
  assert.deepEqual(live.line("resources")?.after, books);
  assert.equal((live.line("classes")?.after as Input[])[0]!.joinUrl, JOIN_URL);
  assert.equal(await click(live.id), "done");

  // Published: the same edit waits now.
  const edit = await asks("workshop_edit", {
    workshopId,
    title: "Timers, all of it",
  });
  assert.match(edit.text, /every learner is told/u);
  assert.equal(await click(edit.id), "done");
  const priced = await asks("workshop_price", {
    workshopId,
    priceMinor: 49_900,
  });
  assert.match(priced.text, /can no longer join/u);
  await clickWithProof(priced);

  const seat = await asks("registrant_add", {
    workshopId,
    learner: secondCode,
  });
  assert.match(seat.text, /They are told/u);
  await clickWithProof(seat);
  assert.match(
    await cannot("registrant_add", { workshopId, learner: secondCode }),
    /ALREADY_REGISTERED/u,
  );
  const { registrants, total } = (await read(asker, "registrants", {
    workshopId,
  })) as { registrants: Input[]; total: number };
  assert.equal(total, 1);
  assert.equal(registrants[0]!.learnerCode, secondCode);
  const out = await asks("registrant_remove", {
    workshopId,
    learner: secondCode,
  });
  assert.match(out.page.summary, /Meera Xylophone/u);
  await clickWithProof(out);

  const mail = await asks("workshop_email", {
    workshopId,
    audience: "registered",
  });
  assert.equal(await click(mail.id), "done");
  // A second email within minutes is not sent, and is not called done.
  const twice = await asks("workshop_email", {
    workshopId,
    audience: "registered",
  });
  assert.equal(await click(twice.id), "failed");
  await cannot("workshop_delete", { workshopId });
  const cancel = await asks("workshop_cancel", {
    workshopId,
    reason: "The teacher is ill",
    refundPaid: true,
  });
  assert.match(cancel.text, /The teacher is ill/u);
  assert.equal(cancel.line("refunds")?.after, 0);
  await clickWithProof(cancel);
  const gone = await asks("workshop_delete", { workshopId });
  assert.equal(gone.line("seatsLost")?.after, 0);
  await clickWithProof(gone);
});

await test("a cancelled paid workshop's page says how many are refunded, and a removed payer that no money goes back", async () => {
  const { id: workshopId } = await change("workshop_add", {
    title: "Paid day",
    summary: "A paid day",
    sessions: [{ ...classOn(9), joinUrl: JOIN_URL }],
  });
  const orderId = crypto.randomUUID();
  await flow.database
    .insertInto("orders")
    .values({
      id: orderId,
      user_id: meera.userId,
      status: "paid",
      order_number: "T-1",
      currency: "INR",
      subtotal_amount: 49_900,
      total_amount: 49_900,
      expires_at: new Date(),
      paid_at: new Date(),
    })
    .execute();
  await flow.database
    .insertInto("workshop_registrations")
    .values({
      id: crypto.randomUUID(),
      workshop_id: workshopId as string,
      user_id: meera.userId,
      source: "order",
      order_id: orderId,
    })
    .execute();
  const paid = await asks("workshop_cancel", {
    workshopId,
    reason: "Too few seats",
    refundPaid: true,
  });
  assert.equal(paid.line("refunds")?.after, 1);
  const unpaid = await asks("workshop_cancel", {
    workshopId,
    reason: "Too few seats",
  });
  assert.match(unpaid.text, /no money goes back/iu);
  const removed = await asks("registrant_remove", {
    workshopId,
    learner: secondCode,
  });
  assert.match(removed.text, /no money goes back/iu);
});

await test("a meeting takes staff at once, and learners by code after a click", async () => {
  const { meetingId } = await change("meeting_add", {
    title: "Planning",
    startsAt: at(2),
    timeZone: "Asia/Kolkata",
    staffIds: [boss.userId],
  });
  assert.match(
    await cannot("meeting_invite_staff", {
      meetingId,
      staffIds: [meera.userId],
    }),
    /NOT_STAFF/u,
  );
  await change("meeting_invite_staff", {
    meetingId,
    staffIds: [teacher.userId],
  });
  const learner = await asks("meeting_invite_learners", {
    meetingId,
    learners: [secondCode],
  });
  assert.match(learner.page.summary, /Meera Xylophone/u);
  assert.match(learner.text, /They are told/u);
  assert.ok(learner.line("starts")?.after);
  assert.equal(await click(learner.id), "done");
  const meeting = await read(asker, "meeting", { meetingId });
  const people = meeting.people as Input[];
  assert.equal(people.length, 3);
  assert.ok(people.some((one) => one.learnerCode === secondCode));
  const later = await asks("meeting_edit", { meetingId, startsAt: at(3) });
  assert.match(later.text, /told of the new time/u);
  assert.equal(await click(later.id), "done");
  const renamed = await asks("meeting_edit", { meetingId, title: "Later" });
  assert.match(renamed.text, /not told/u);
  await read(asker, "live_status", {
    workshopId: meetingId,
    sessionId: meeting.sessionId,
  });
  await asks("live_start", {
    workshopId: meetingId,
    sessionId: meeting.sessionId,
  });
  const { workshops } = (await read(asker, "workshops", {
    tab: "meetings",
  })) as { workshops: Input[] };
  assert.equal(workshops.length, 1);
  // A meeting is no workshop: its own actions say what they do.
  await cannot("workshop_edit", { workshopId: meetingId, title: "Other" });
});

await test("a name with an email in it is masked in the list of waiting requests too", async () => {
  const { id: workshopId } = await change("workshop_add", {
    title: `Call ${email!}`,
  });
  const { id } = await asks("workshop_price", { workshopId, priceMinor: 100 });
  const answer = await asker.call("check_confirm", { confirmId: id });
  assert.match(answer.text, /Change the price/u);
  noSecret(answer.text, "check_confirm");
});

await test("an app that tries again makes no second task, workshop or meeting", async () => {
  const again = async (action: string, input: Input) => {
    await change(action, input);
    assert.match(await cannot(action, input), /ALREADY_THERE/u);
  };
  await again("task_add", { title: "Check the slides" });
  await again("task_add", { title: "Nobody's yet", assigneeId: null });
  await again("workshop_add", { title: "Streams in depth" });
  const meeting = { title: "Weekly", timeZone: "Asia/Kolkata" };
  await again("meeting_add", { ...meeting, startsAt: at(4) });
  await again("meeting_add", meeting);
  // The same name on another day is another meeting.
  await change("meeting_add", { ...meeting, startsAt: at(11) });
});

await close();
await flow.close();
