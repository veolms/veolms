/**
 * TA accounts: an admin makes one for a learner. Its sign-in codes go to
 * that learner's notices chat, never by email; it learns every published
 * course and answers learners' discussions, and nothing else; an admin may
 * suspend, relink or remove it, and every step is in its activity log.
 */
// First: the environment, before the API's config is read below.
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import { config } from "../../src/config.ts";
import {
  newLearner,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  courseAccess,
  createCourse,
  enrollForFree,
} from "./setup/flow-courses.ts";

const flow = await startFlowApp({ logErrors: true });
const admin = await signedInAdmin(flow);
const main = await signedUpLearner(flow, "tamain");
const asker = await signedUpLearner(flow, "taasker");
const paid = await createCourse(flow, { title: "TA Paid", pricing: "paid" });
const free = await createCourse(flow, { title: "TA Free", pricing: "free" });
const draft = await createCourse(flow, { title: "TA Draft", status: "draft" });
const taEmail = newLearner("ta").email;
// Only members post in a free course: the asker joins it.
await enrollForFree(asker.client, free);

interface TaAccount {
  userId: string;
  email: string;
  title: string | null;
  status: string;
  mainState: string;
  roles: { id: string; name: string }[];
  hasExtraRoles: boolean;
}

interface Room {
  id: string;
  notices?: boolean;
  me: { canPost: boolean; cannotPostReason: string | null };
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

async function noticesRoom(client: FlowClient): Promise<Room> {
  const { rooms } = ok<{ rooms: Room[] }>(await client.get("/v1/chat/rooms"));
  const room = rooms.find((candidate) => candidate.notices);
  assert.ok(room, "the learner has a notices chat");
  return room;
}

async function noticeTexts(client: FlowClient): Promise<string[]> {
  const room = await noticesRoom(client);
  const { messages } = ok<{ messages: { body: string }[] }>(
    await client.get(`/v1/chat/rooms/${room.id}/messages`),
  );
  return messages.map((message) => message.body);
}

/** Asks for the TA's code; the resend wait (1 s here) is waited out. */
async function askForCode(client: FlowClient) {
  let sent = await client.post<{ channel: string }>("/v1/auth/otp/send", {
    email: taEmail,
  });
  for (let retry = 0; sent.status === 429 && retry < 3; retry += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    sent = await client.post("/v1/auth/otp/send", { email: taEmail });
  }
  return sent;
}

/** The newest code in the main learner's notices chat. */
async function codeFromChat(): Promise<string> {
  const texts = await noticeTexts(main.client);
  const latest = [...texts]
    .reverse()
    .find((text) => /^\d{6} is your sign-in code for /u.test(text));
  assert.ok(latest, `a code is in the chat: ${JSON.stringify(texts)}`);
  return /^(\d{6})/u.exec(latest)![1]!;
}

async function signInTa(): Promise<FlowClient> {
  const client = flow.visitor();
  const sent = ok<{ channel: string }>(await askForCode(client));
  assert.equal(sent.channel, "chat");
  const code = await codeFromChat();
  ok(await client.post("/v1/auth/login", { email: taEmail, code }));
  return client;
}

let ta: TaAccount;
let taClient: FlowClient;

test.after(async () => {
  await flow.close();
});

test("an admin makes a learner a TA: a new account with the TA badge, codes to the learner's chat", async () => {
  const before = ok<{
    account: TaAccount | null;
    suggestedEmail: string | null;
  }>(await admin.get(`/v1/team/ta-accounts/by-main/${main.userId}`));
  assert.equal(before.account, null);

  // A learner can't make one.
  refused(
    await asker.client.post("/v1/team/ta-accounts", {
      mainUserId: main.userId,
      email: taEmail,
    }),
    403,
    "PERMISSION_DENIED",
  );

  ta = ok<{ account: TaAccount }>(
    await admin.post("/v1/team/ta-accounts", {
      mainUserId: main.userId,
      email: taEmail,
    }),
  ).account;
  assert.equal(ta.email, taEmail);
  assert.equal(ta.title, "TA");
  assert.equal(ta.status, "active");
  assert.equal(ta.mainState, "ok");
  assert.deepEqual(
    ta.roles.map((role) => role.name),
    ["TA"],
  );
  assert.equal(ta.hasExtraRoles, false);

  // Nothing is mailed to the TA address.
  assert.equal(
    flow.email.sent.some((mail) => mail.to === taEmail),
    false,
    "no email to the TA address",
  );

  // One learner, one TA account; a TA can't be another TA's learner.
  refused(
    await admin.post("/v1/team/ta-accounts", {
      mainUserId: main.userId,
      email: newLearner("ta2").email,
    }),
    409,
    "TA_ALREADY_LINKED",
  );
  refused(
    await admin.post("/v1/team/ta-accounts", {
      mainUserId: ta.userId,
      email: newLearner("ta3").email,
    }),
    409,
    "TA_MAIN_INVALID",
  );

  const texts = await noticeTexts(main.client);
  assert.ok(
    texts.some((text) => text.includes(`Sign in as ${taEmail}`)),
    "the learner is told in their notices chat",
  );
});

test("the notices chat is read-only and can't be blocked", async () => {
  const room = await noticesRoom(main.client);
  assert.equal(room.me.canPost, false);
  assert.equal(room.me.cannotPostReason, "notices");
  refused(
    await main.client.post(`/v1/chat/rooms/${room.id}/messages`, {
      clientId: crypto.randomUUID(),
      body: "hello?",
    }),
    403,
    "CHAT_NOTICES_READ_ONLY",
  );
});

test("the TA signs in with the code sent to the learner's chat, never by email", async () => {
  taClient = await signInTa();
  assert.equal(await taClient.whoAmI(), ta.userId);
  assert.equal(
    flow.email.sent.some((mail) => mail.to === taEmail),
    false,
    "the code was not emailed",
  );

  const texts = await noticeTexts(main.client);
  assert.ok(
    texts.some((text) => text.includes(`New sign-in to ${taEmail}`)),
    "the learner is told of the sign-in",
  );
  assert.ok(
    texts.some((text) => text.includes("It has been used")),
    "the used code is struck out",
  );

  const me = ok<{ isTaAccount?: boolean; roles: string[] }>(
    await taClient.get("/v1/auth/me"),
  );
  assert.equal(me.isTaAccount, true);
});

test("the TA can't change its own profile", async () => {
  refused(
    await taClient.patch("/v1/auth/me", { displayName: "Someone else" }),
    403,
    "PROFILE_MANAGED_BY_ADMIN",
  );
});

test("the TA opens every published course, never a draft", async () => {
  const paidAccess = await courseAccess(taClient, paid);
  assert.equal(paidAccess.status, 200);
  assert.equal(paidAccess.access?.access, "full");
  assert.equal(paidAccess.access?.viewer, "learner");

  const draftAccess = await courseAccess(taClient, draft);
  assert.equal(draftAccess.status, 404);

  // A learner without the course still sees it locked.
  const learnerAccess = await courseAccess(asker.client, paid);
  assert.equal(learnerAccess.access?.access, "limited");
});

test("the TA is refused the admin area", async () => {
  for (const url of [
    "/v1/students",
    "/v1/orders/stats",
    "/v1/team/members",
    "/v1/coupons",
    "/v1/team/ta-accounts",
  ]) {
    const response = await taClient.get(url);
    assert.equal(response.status, 403, `${url} answered ${response.status}`);
  }
});

test("the TA reads a learner's question and answers it, with its TA badge", async () => {
  const lessonId = free.lessons[0]!.id;
  const thread = ok<{ id: string }>(
    await asker.client.post(
      `/v1/courses/${free.id}/lessons/${lessonId}/threads`,
      {
        courseId: free.id,
        lessonId,
        kind: "question",
        title: "Why does this loop never end?",
        content: "Why does this loop never end?",
        visibility: "public",
      },
    ),
    201,
  );

  // The TA sees learners' posts in Discussions, as staff do.
  const workspace = ok<{ items: { id: string }[] }>(
    await taClient.get(
      `/v1/discussions/workspace?tab=q-and-a&courseId=${free.id}`,
    ),
  );
  assert.ok(
    workspace.items.some((item) => item.id === thread.id),
    "the question is in the TA's Discussions",
  );
  // The All tab, every course: what the Discussions page opens on.
  const everyCourse = ok<{ items: { id: string }[] }>(
    await taClient.get(`/v1/discussions/workspace?tab=all`),
  );
  assert.ok(
    everyCourse.items.some((item) => item.id === thread.id),
    "the question is in the TA's All tab",
  );

  const reply = ok<{ id: string }>(
    await taClient.post(`/v1/threads/${thread.id}/replies`, {
      content: "Your counter never changes inside the loop.",
    }),
    201,
  );
  const { replies } = ok<{
    replies: { id: string; author: { title?: string | null } }[];
  }>(await asker.client.get(`/v1/threads/${thread.id}/replies`));
  const answer = replies.find((candidate) => candidate.id === reply.id);
  assert.equal(answer?.author.title, "TA");

  // The TA answers in a paid course it never bought, too.
  const paidLesson = paid.lessons[0]!.id;
  const paidThread = ok<{ id: string }>(
    await taClient.post(
      `/v1/courses/${paid.id}/lessons/${paidLesson}/threads`,
      {
        courseId: paid.id,
        lessonId: paidLesson,
        kind: "comment",
        content: "Tip: watch the next lesson first.",
        visibility: "public",
      },
    ),
    201,
  );
  assert.ok(paidThread.id);

  // Not in a draft course.
  const draftLesson = draft.lessons[0]!.id;
  const draftPost = await taClient.post(
    `/v1/courses/${draft.id}/lessons/${draftLesson}/threads`,
    {
      courseId: draft.id,
      lessonId: draftLesson,
      kind: "comment",
      content: "Should not be here",
      visibility: "public",
    },
  );
  assert.notEqual(draftPost.status, 201);
});

test("the TA has every published course's group in its chats, never a draft's", async () => {
  const group = ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${paid.id}/room`),
  ).room.id;
  const { rooms } = ok<{ rooms: Room[] }>(await taClient.get("/v1/chat/rooms"));
  assert.ok(
    rooms.some((room) => room.id === group),
    "the paid course's group is in the TA's chat list",
  );
  ok(await taClient.get(`/v1/chat/rooms/${group}/messages`));

  const draftGroup = await admin.post(`/v1/chat/courses/${draft.id}/room`);
  if (draftGroup.status === 200) {
    const draftRoomId = (draftGroup.body.data as { room: { id: string } }).room
      .id;
    const again = ok<{ rooms: Room[] }>(await taClient.get("/v1/chat/rooms"));
    assert.ok(!again.rooms.some((room) => room.id === draftRoomId));
  }
});

test("the notices chat shows the app icon, not the wide academy logo", async () => {
  const sender = ok<{ avatarUrl: string | null; appIconUrl: string }>(
    await admin.get("/v1/chat/notices-sender"),
  );
  assert.match(sender.appIconUrl, /\/static\/app-icon-192\.png$/u);
  assert.equal(sender.avatarUrl, sender.appIconUrl);
});

test("the TA's activity shows its sign-ins and answers", async () => {
  const { events } = ok<{ events: { action: string }[] }>(
    await admin.get(`/v1/team/ta-accounts/${ta.userId}/activity`),
  );
  const actions = events.map((event) => event.action);
  for (const action of [
    "ta.created",
    "sign_in.code_sent",
    "sign_in.succeeded",
    "discussion.reply_created",
    "discussion.thread_created",
  ]) {
    assert.ok(actions.includes(action), `${action} in ${actions.join(", ")}`);
  }
});

function latestCode(texts: string[]): string | null {
  const latest = [...texts]
    .reverse()
    .find((text) => /^\d{6} is your sign-in code for /u.test(text));
  return latest ? /^(\d{6})/u.exec(latest)![1]! : null;
}

test("an admin signs in as the TA: the code goes to the admin's chats, never the learner's", async () => {
  refused(
    await main.client.post(
      `/v1/team/ta-accounts/${ta.userId}/admin-sign-in`,
      {},
    ),
    403,
    "PERMISSION_DENIED",
  );
  const learnerBefore = (await noticeTexts(main.client)).length;
  const asked = ok<{ email: string; minutes: number }>(
    await admin.post(`/v1/team/ta-accounts/${ta.userId}/admin-sign-in`, {}),
  );
  assert.deepEqual(asked, { email: taEmail, minutes: 15 });

  const client = flow.visitor();
  assert.equal(
    ok<{ channel: string }>(await askForCode(client)).channel,
    "chat",
  );
  const code = latestCode(await noticeTexts(admin));
  assert.ok(code, "the code is in the admin's own notices chat");
  assert.equal(
    (await noticeTexts(main.client)).length,
    learnerBefore,
    "nothing new in the learner's chat",
  );
  ok(await client.post("/v1/auth/login", { email: taEmail, code }));
  assert.ok(await client.whoAmI(), "the admin is in as the TA");
  assert.ok(
    (await noticeTexts(admin)).some((text) =>
      text.startsWith(`New sign-in to ${taEmail}`),
    ),
    "the admin is told of the sign-in",
  );

  const { events } = ok<{
    events: {
      action: string;
      actor: { userId: string } | null;
      details: Record<string, unknown>;
    }[];
  }>(await admin.get(`/v1/team/ta-accounts/${ta.userId}/activity`));
  const requested = events.find(
    (event) => event.action === "sign_in.admin_requested",
  );
  assert.ok(requested?.actor, "the request names the admin");
  const signedIn = events.find((event) => event.action === "sign_in.succeeded");
  assert.equal(signedIn?.details.byAdminUserId, requested.actor.userId);

  // Used once: the next code goes to the learner again.
  ok(await askForCode(flow.visitor()));
  assert.equal(
    (await noticeTexts(main.client)).length,
    learnerBefore + 1,
    "the next code is the learner's",
  );
});

test("an account with more than the TA role can't be signed in to by an admin", async () => {
  ok(
    await admin.put(`/v1/team/members/${ta.userId}/roles`, {
      roleIds: [ta.roles[0]!.id, SYSTEM_ROLES.instructor.id],
    }),
  );
  refused(
    await admin.post(`/v1/team/ta-accounts/${ta.userId}/admin-sign-in`, {}),
    409,
    "TA_HAS_EXTRA_ROLES",
  );
  ok(
    await admin.put(`/v1/team/members/${ta.userId}/roles`, {
      roleIds: [ta.roles[0]!.id],
    }),
  );
});

/** Staff two-factor on, as in production (the flow tests skip it). */
async function withStaffTwoFactor<T>(work: () => Promise<T>): Promise<T> {
  Object.assign(config, { SKIP_ADMIN_MFA: false });
  clearAllCaches();
  try {
    return await work();
  } finally {
    Object.assign(config, { SKIP_ADMIN_MFA: true });
    clearAllCaches();
  }
}

test("with only the TA role there is no second step; another role brings it", async () => {
  // The admin itself has no second step set up here, so the admin's own
  // calls run outside the two-factor window.
  await withStaffTwoFactor(async () => {
    const client = await signInTa();
    const me = ok<{ mfaVerified: boolean }>(await client.get("/v1/auth/me"));
    assert.equal(me.mfaVerified, true, JSON.stringify(me));
    // Answering learners works straight away.
    ok(await client.get(`/v1/discussions/workspace?tab=q-and-a`));
  });

  ok(
    await admin.put(`/v1/team/members/${ta.userId}/roles`, {
      roleIds: [ta.roles[0]!.id, SYSTEM_ROLES.instructor.id],
    }),
  );
  const again = ok<{ account: TaAccount }>(
    await admin.get(`/v1/team/ta-accounts/${ta.userId}`),
  ).account;
  assert.equal(again.hasExtraRoles, true);

  await withStaffTwoFactor(async () => {
    const withRole = await signInTa();
    const owed = ok<{ mfaVerified: boolean }>(
      await withRole.get("/v1/auth/me"),
    );
    assert.equal(owed.mfaVerified, false, "the second step is owed now");
  });

  // Back to the TA role alone for the rest of the file.
  ok(
    await admin.put(`/v1/team/members/${ta.userId}/roles`, {
      roleIds: [ta.roles[0]!.id],
    }),
  );
  taClient = await signInTa();
});

test("the TA role stays while it is a TA account; Remove from team is refused", async () => {
  refused(
    await admin.put(`/v1/team/members/${ta.userId}/roles`, { roleIds: [] }),
    409,
    "TA_ACCOUNT_REMOVE_INSTEAD",
  );
  refused(
    await admin.delete(`/v1/team/members/${ta.userId}`),
    409,
    "TA_ACCOUNT_REMOVE_INSTEAD",
  );
  refused(
    await admin.put(`/v1/team/members/${ta.userId}/roles`, {
      roleIds: [SYSTEM_ROLES.instructor.id],
    }),
    400,
    "TA_ROLE_REQUIRED",
  );
});

test("suspending signs the TA out and stops its codes; resuming lets it in again", async () => {
  ok(
    await admin.patch(`/v1/team/ta-accounts/${ta.userId}`, {
      status: "suspended",
    }),
  );
  assert.equal(await taClient.whoAmI(), null, "signed out");
  refused(await askForCode(flow.visitor()), 403, "TA_SIGN_IN_UNAVAILABLE");

  ok(
    await admin.patch(`/v1/team/ta-accounts/${ta.userId}`, {
      status: "active",
    }),
  );
  taClient = await signInTa();
  assert.equal(await taClient.whoAmI(), ta.userId);
});

test("relinking sends the codes to the new learner and signs the TA out", async () => {
  const other = await signedUpLearner(flow, "tamain2");
  ok(
    await admin.patch(`/v1/team/ta-accounts/${ta.userId}`, {
      mainUserId: other.userId,
    }),
  );
  assert.equal(await taClient.whoAmI(), null, "signed out");

  const client = flow.visitor();
  ok(await askForCode(client));
  const texts = await noticeTexts(other.client);
  const code = /^(\d{6}) is/u.exec(
    [...texts].reverse().find((text) => /^\d{6} is/u.test(text)) ?? "",
  )?.[1];
  assert.ok(code, "the new learner got the code");
  ok(await client.post("/v1/auth/login", { email: taEmail, code }));

  // Back to the first learner for the rest of the file.
  ok(
    await admin.patch(`/v1/team/ta-accounts/${ta.userId}`, {
      mainUserId: main.userId,
    }),
  );
});

test("removing the TA account closes it, frees its email, and tells the learner", async () => {
  const countCodes = async () =>
    (await noticeTexts(main.client)).filter((text) => /^\d{6} is/u.test(text))
      .length;
  const codesBefore = await countCodes();
  ok(await admin.delete(`/v1/team/ta-accounts/${ta.userId}`));
  assert.equal(await taClient.whoAmI(), null, "signed out");

  // The address is no account now: a code request is answered as for any
  // unknown address, and nothing goes to the learner's chat.
  await askForCode(flow.visitor());
  assert.equal(await countCodes(), codesBefore, "no new code in the chat");

  const texts = await noticeTexts(main.client);
  assert.ok(
    texts.some((text) => text.includes("was removed")),
    "the learner is told",
  );

  const after = ok<{ account: TaAccount | null }>(
    await admin.get(`/v1/team/ta-accounts/by-main/${main.userId}`),
  );
  assert.equal(after.account, null);

  // The address may be used again.
  const again = ok<{ account: TaAccount }>(
    await admin.post("/v1/team/ta-accounts", {
      mainUserId: main.userId,
      email: taEmail,
    }),
  ).account;
  assert.notEqual(again.userId, ta.userId);
});
