/**
 * Staff changing a learner's email or mobile number signs that learner out
 * everywhere at once: browsers, the editor, open live connections and
 * pushes. Nothing already on its way (a code, a half-finished change, a
 * sign-in at the same moment) gets the previous holder back in.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mock, test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { clearAllCaches } from "@veolms/api-core";
import {
  isReadCopyPreferred,
  withReadCopy,
  type Database,
} from "@veolms/database";
import { sql, type Transaction } from "kysely";
import pg from "pg";

import {
  newLearner,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";
import { whileAccountChanges } from "./setup/row-lock.ts";
import { config } from "../../src/config.ts";
import { createSessionService } from "../../src/modules/auth/index.ts";
import { insertInvitation } from "../../src/modules/team/invitations/invitations.repository.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await flow.app.listen({ port: 0, host: "127.0.0.1" });

test.after(() => flow.close());

/** A number no other test uses. */
function newNumber(): string {
  return `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
}

function changeContact(
  username: string,
  contact: { email: string; phoneNo: string | null },
  client = admin,
) {
  return client.patch(`/v1/students/${username}/contact`, contact);
}

async function setPhone(userId: string, phone: string, confirmed: boolean) {
  await flow.database
    .updateTable("users")
    .set({ phone_no: phone, phone_verified_at: confirmed ? new Date() : null })
    .where("id", "=", userId)
    .execute();
}

async function liveSessions(userId: string): Promise<number> {
  const rows = await flow.database
    .selectFrom("sessions")
    .select("id")
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .execute();
  return rows.length;
}

/** What the last message about a contact change said. */
function lastNotice(address: string): string {
  const mail = flow.email.sent.findLast(
    (message) =>
      message.to === address.toLowerCase() &&
      /(changed|removed)/u.test(message.subject),
  );
  return mail?.text ?? "";
}

test("every real change of an email or number signs the learner out; saving the same does not", async () => {
  const { learner, userId } = await signedUpLearner(flow, "everychange");
  let email = learner.email.toLowerCase();
  let phoneNo: string | null = null;
  const steps: [string, () => { email: string; phoneNo: string | null }][] = [
    ["a first number", () => ({ email, phoneNo: newNumber() })],
    ["an unconfirmed number replaced", () => ({ email, phoneNo: newNumber() })],
    ["an unconfirmed number removed", () => ({ email, phoneNo: null })],
    [
      "the email replaced",
      () => ({ email: newLearner("next").email.toLowerCase(), phoneNo }),
    ],
  ];
  for (const [what, next] of steps) {
    const phone = flow.visitor();
    const laptop = flow.visitor();
    assert.equal((await phone.signIn(email)).status, 200);
    assert.equal((await laptop.signIn(email)).status, 200);

    // Saved as it is: nobody is signed out.
    const same = await changeContact(learner.username, { email, phoneNo });
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.equal(await phone.whoAmI(), userId, `before ${what}`);

    const contact = next();
    const told = email;
    const saved = await changeContact(learner.username, contact);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(await phone.whoAmI(), null, what);
    assert.equal(await laptop.whoAmI(), null, what);
    assert.equal(await liveSessions(userId), 0, what);
    assert.match(lastNotice(told), /All devices were signed out/u, what);
    ({ email, phoneNo } = contact);
  }
});

test("an admin changing their own number keeps the browser they use, and the notice says so", async () => {
  // Enrolled, as owners testing their site are: the students list finds them.
  await enrollForFree(admin, await createCourse(flow, { pricing: "free" }));
  const account = await flow.database
    .selectFrom("users")
    .select(["username", "email", "phone_no"])
    .where("id", "=", FLOW_ADMIN.id)
    .executeTakeFirstOrThrow();
  await flow.database
    .updateTable("users")
    .set({ email_verified_at: new Date() })
    .where("id", "=", FLOW_ADMIN.id)
    .execute();
  const elsewhere = await signedInAdmin(flow);

  const saved = await changeContact(account.username, {
    email: account.email!,
    phoneNo: newNumber(),
  });

  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(await admin.whoAmI(), FLOW_ADMIN.id);
  assert.equal(await elsewhere.whoAmI(), null);
  assert.match(lastNotice(account.email!), /Other devices were signed out/u);
  await flow.database
    .updateTable("users")
    .set({ phone_no: account.phone_no, phone_verified_at: null })
    .where("id", "=", FLOW_ADMIN.id)
    .execute();
});

test("a sign-in with a code to the old email, at the same moment, leaves no session", async () => {
  const { learner, userId } = await signedUpLearner(flow, "race");
  const thief = flow.visitor();
  const code = await thief.requestCode(learner.email);

  const answer = await whileAccountChanges(
    flow.database,
    userId,
    (trx) =>
      trx
        .updateTable("users")
        .set({ email: newLearner("moved").email.toLowerCase() })
        .where("id", "=", userId)
        .execute(),
    () => thief.post("/v1/auth/login", { email: learner.email, code }),
  );

  assert.equal(answer.status, 409, JSON.stringify(answer.body));
  assert.equal(await thief.whoAmI(), null);
});

test("sign-ins and changes sent together never leave a session behind", async () => {
  for (let round = 0; round < 12; round += 1) {
    const { learner, userId } = await signedUpLearner(flow, "together");
    const old = flow.visitor();
    const code = await old.requestCode(learner.email);
    const [, saved] = await Promise.all([
      old.post("/v1/auth/login", { email: learner.email, code }),
      sleep(round * 2).then(() =>
        changeContact(learner.username, {
          email: newLearner("away").email,
          phoneNo: null,
        }),
      ),
    ]);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(await old.whoAmI(), null, `round ${round}`);
    assert.equal(await liveSessions(userId), 0, `round ${round}`);
  }
});

test("a Google sign-in at the same moment neither signs in nor links itself again", async () => {
  const { learner, userId } = await signedUpLearner(flow, "googler");
  const visitor = flow.visitor();
  const redirectUri = `${new URL(config.WEB_URL).origin}/oauth/callback`;
  const started = await visitor.post<{ url: string }>("/v1/auth/oauth/url", {
    provider: "google",
    redirectUri,
  });
  const state = new URL(started.body.data!.url).searchParams.get("state");
  const google = mock.method(
    globalThis,
    "fetch",
    async (input: string | URL | Request) =>
      Response.json(
        String(input).includes("token")
          ? { access_token: "a" }
          : { sub: learner.email, email: learner.email, email_verified: true },
      ),
  );

  const answer = await whileAccountChanges(
    flow.database,
    userId,
    (trx) =>
      trx
        .updateTable("users")
        .set({ email: newLearner("moved").email.toLowerCase() })
        .where("id", "=", userId)
        .execute(),
    () =>
      visitor.post("/v1/auth/oauth/login", {
        provider: "google",
        code: "code",
        state,
        redirectUri,
      }),
  ).finally(() => google.mock.restore());

  assert.equal(answer.status, 409, JSON.stringify(answer.body));
  assert.equal(await visitor.whoAmI(), null);
  const links = await flow.database
    .selectFrom("oauth_accounts")
    .select("id")
    .where("user_id", "=", userId)
    .execute();
  assert.equal(links.length, 0);
});

test("codes already sent and a half-finished change of the learner's own stop working", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "halfway");
  const number = newNumber();
  await setPhone(userId, number, true);
  // Their own change of the number, its first step already proven.
  const started = await client.post<{ id: string }>(
    "/v1/auth/me/contact-changes",
    { channel: "phone" },
  );
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const signInCode = await flow.visitor().requestCode(learner.email);

  const saved = await changeContact(learner.username, {
    email: newLearner("elsewhere").email,
    phoneNo: number,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  const openCodes = await flow.database
    .selectFrom("otp_codes")
    .select(["purpose", "identifier"])
    .where("identifier", "in", [learner.email.toLowerCase(), number])
    .where("consumed_at", "is", null)
    .execute();
  assert.deepEqual(openCodes, []);
  const openChanges = await flow.database
    .selectFrom("contact_changes")
    .select("id")
    .where("user_id", "=", userId)
    .where("completed_at", "is", null)
    .where("expires_at", ">", new Date())
    .execute();
  assert.deepEqual(openChanges, []);
  const visitor = flow.visitor();
  const refused = await visitor.post("/v1/auth/login", {
    email: learner.email,
    code: signInCode,
  });
  assert.ok(refused.status >= 400, String(refused.status));
  assert.equal(await visitor.whoAmI(), null);
});

test("a number being confirmed at the same moment is not added after the change", async () => {
  const { client, userId } = await signedUpLearner(flow, "adding");
  const own = newNumber();
  const sent = await client.post("/v1/auth/me/phone/otp/send", {
    phoneNo: own,
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));

  const answer = await whileAccountChanges(
    flow.database,
    userId,
    (trx) =>
      trx
        .updateTable("users")
        .set({ email: newLearner("moved").email.toLowerCase() })
        .where("id", "=", userId)
        .execute(),
    () =>
      client.post("/v1/auth/me/phone/otp/verify", {
        phoneNo: own,
        code: flow.sms.lastCodeFor(own),
      }),
  );

  assert.equal(answer.status, 409, JSON.stringify(answer.body));
  const after = await flow.database
    .selectFrom("users")
    .select("phone_no")
    .where("id", "=", userId)
    .executeTakeFirstOrThrow();
  assert.equal(after.phone_no, null);
});

test("a code handed to the editor before the change signs no editor in after it", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "editor");
  const handoff = () =>
    client.post<{ code: string }>("/v1/auth/editor/handoff");
  const exchange = (code: string) =>
    flow.visitor().post("/v1/auth/editor/exchange", { code });
  const used = (await handoff()).body.data!.code;
  assert.equal((await exchange(used)).status, 200);
  const waiting = (await handoff()).body.data!.code;

  const saved = await changeContact(learner.username, {
    email: newLearner("newplace").email,
    phoneNo: null,
  });
  assert.equal(saved.status, 200);

  assert.equal((await exchange(waiting)).status, 401);
  const tokens = await flow.database
    .selectFrom("editor_tokens")
    .select("id")
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .execute();
  assert.equal(tokens.length, 0);
});

test("pushes no longer reach the devices, one without a known login included", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "pushed");
  assert.equal(await client.whoAmI(), userId);
  const session = await flow.database
    .selectFrom("sessions")
    .select("id")
    .where("user_id", "=", userId)
    .executeTakeFirstOrThrow();
  for (const sessionId of [session.id, null]) {
    await flow.database
      .insertInto("push_devices")
      .values({
        id: crypto.randomUUID(),
        user_id: userId,
        fid: crypto.randomUUID(),
        application_id: "flow-test",
        platform: "android",
        session_id: sessionId,
        push_allowed: true,
      } as never)
      .execute();
  }

  await changeContact(learner.username, {
    email: learner.email,
    phoneNo: newNumber(),
  });

  const left = await flow.database
    .selectFrom("push_devices")
    .select("id")
    .where("user_id", "=", userId)
    .execute();
  assert.equal(left.length, 0);
});

/** Opens a live connection; `closed` resolves when the server ends it. */
async function openStream(t: TestContext, client: FlowClient, path: string) {
  const { port } = flow.app.server.address() as AddressInfo;
  const cookie = [...client.cookies].map((pair) => pair.join("=")).join("; ");
  const request = http.get({
    host: "127.0.0.1",
    port,
    path,
    headers: { cookie },
  });
  const response = await new Promise<http.IncomingMessage>(
    (resolve, reject) => {
      request.on("response", resolve);
      request.on("error", reject);
    },
  );
  // The app waits for open streams when it closes.
  t.after(() => request.destroy());
  assert.equal(response.statusCode, 200, path);
  let text = "";
  response.setEncoding("utf8");
  response.on("data", (chunk: string) => (text += chunk));
  const closed = new Promise<number>((resolve) =>
    response.on("end", () => resolve(Date.now())),
  );
  return { closed, text: () => text };
}

test("open chat and notification streams end within a second", async (t) => {
  const { client, learner } = await signedUpLearner(flow, "streaming");
  const bystander = await signedUpLearner(flow, "watching");
  const paths = ["/v1/chat/stream", "/v1/notifications/stream"];
  const streams = await Promise.all(
    paths.map((path) => openStream(t, client, path)),
  );
  const other = await openStream(t, bystander.client, paths[0]!);
  let otherEnded = false;
  void other.closed.then(() => (otherEnded = true));

  const before = Date.now();
  await changeContact(learner.username, {
    email: learner.email,
    phoneNo: newNumber(),
  });
  for (const [index, stream] of streams.entries()) {
    const at = await Promise.race([stream.closed, sleep(1_000, null)]);
    assert.ok(at !== null, `${paths[index]} stayed open`);
    assert.match(stream.text(), /event: session\.ended/u, "the page is told");
    t.diagnostic(`${paths[index]} ended ${at - before} ms after the request`);
  }
  assert.equal(otherEnded, false, "somebody else's stream stays");
});

test("a video's progress stream ends too, for a team member an admin moves", async (t) => {
  const { client, learner, userId } = await signedUpLearner(flow, "uploader");
  const role = await flow.database
    .selectFrom("roles")
    .select("id")
    .where("name", "=", "instructor")
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: userId, role_id: role.id })
    .execute();
  const signedIn = await client.signIn(learner.email);
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
  await flow.database
    .updateTable("sessions")
    .set({ mfa_verified: true })
    .where("user_id", "=", userId)
    .execute();
  clearAllCaches();
  const mediaId = crypto.randomUUID();
  await flow.database
    .insertInto("media_assets")
    .values({
      id: mediaId,
      owner_id: userId,
      type: "video",
      status: "processing",
      storage_provider: "s3",
      storage_key: `videos/${mediaId}`,
      original_filename: "lesson.mp4",
      mime_type: "video/mp4",
      size_bytes: 1_048_576,
      metadata: JSON.stringify({}),
    } as never)
    .execute();
  await flow.database
    .insertInto("video_jobs")
    .values({
      id: crypto.randomUUID(),
      video_id: mediaId,
      video_key: `videos/${mediaId}`,
      output_prefix: `transcoded/${mediaId}/`,
      status: "queued",
    } as never)
    .execute();
  const stream = await openStream(
    t,
    client,
    `/v1/media/${mediaId}/progress/stream`,
  );
  assert.equal(
    await Promise.race([stream.closed, sleep(300, "open")]),
    "open",
    "it runs while the video is prepared",
  );

  const before = Date.now();
  const saved = await changeContact(learner.username, {
    email: newLearner("movedup").email,
    phoneNo: null,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const at = await Promise.race([stream.closed, sleep(3_000, null)]);
  assert.ok(at !== null, "the progress stream stayed open");
  t.diagnostic(`ended ${at - before} ms after the request`);
});

test("every other API process hears of the change with its commit", async () => {
  const { learner, userId } = await signedUpLearner(flow, "elsewhere");
  const other = new pg.Client({ connectionString: config.DATABASE_URL });
  await other.connect();
  try {
    const heard: string[] = [];
    other.on("notification", (note) => heard.push(note.payload ?? ""));
    await other.query("listen veolms_cache");
    await changeContact(learner.username, {
      email: learner.email,
      phoneNo: newNumber(),
    });
    await other.query("select 1");
    const cleared = heard.flatMap(
      (payload) => (JSON.parse(payload) as { t: string[] }).t,
    );
    assert.ok(cleared.includes(`user:${userId}`), JSON.stringify(heard));
  } finally {
    await other.end();
  }
});

test("whether a session has ended is asked of the main database, never of a copy that may lag", async () => {
  const askedOnCopy: boolean[] = [];
  const watched = flow.database.withPlugin({
    transformQuery({ node }) {
      if (JSON.stringify(node).includes('"name":"sessions"')) {
        askedOnCopy.push(isReadCopyPreferred());
      }
      return node;
    },
    transformResult: async ({ result }) => result,
  });
  const sessions = createSessionService({ database: watched });

  await withReadCopy(() => sessions.authenticate("made-up-token"));

  assert.deepEqual(askedOnCopy, [false]);
});

test("a device that makes room at the device limit has its open stream ended", async (t) => {
  const limit = (maxDevicesPerStudent: number | null) =>
    admin.patch("/v1/platform/settings", {
      security: { maxDevicesPerStudent },
    });
  assert.equal((await limit(1)).status, 200);
  try {
    const { client, learner } = await signedUpLearner(flow, "makesroom");
    const stream = await openStream(t, client, "/v1/notifications/stream");
    // Its first check is over before the other device comes.
    await sleep(200);
    assert.equal((await flow.visitor().signIn(learner.email)).status, 200);
    const at = await Promise.race([stream.closed, sleep(2_000, null)]);
    assert.ok(at !== null, "the stream stayed open");
    assert.equal(await client.whoAmI(), null);
  } finally {
    assert.equal((await limit(null)).status, 200);
  }
});

/**
 * Holds the rows `hold` locks until each request, started in this order,
 * waits for a lock; then lets them go on together. Requests that take the
 * same rows in a different order end each other here.
 */
async function queueUp<T>(
  hold: (trx: Transaction<Database>) => Promise<unknown>,
  requests: (() => Promise<T>)[],
): Promise<T[]> {
  const { answers } = await flow.database.transaction().execute(async (trx) => {
    await hold(trx);
    const pending: Promise<T>[] = [];
    for (const request of requests) {
      pending.push(request());
      const until = Date.now() + 10_000;
      for (;;) {
        const waiting = await sql`
          select pid from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
        `.execute(flow.database);
        if (waiting.rows.length >= pending.length) break;
        assert.ok(Date.now() < until, "a request never waited");
        await sleep(20);
      }
    }
    // Wrapped: a bare promise would be awaited before the commit.
    return { answers: Promise.all(pending) };
  });
  return await answers;
}

test("a change waits for a learner who asks for a code again, and neither fails", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "resends");
  const start = () =>
    client.post("/v1/auth/me/contact-changes", { channel: "email" });
  assert.equal((await start()).status, 200);
  // Long enough ago to ask again.
  await flow.database
    .updateTable("otp_codes")
    .set({ created_at: new Date(Date.now() - 5 * 60_000) })
    .where("requester_user_id", "=", userId)
    .execute();

  const [again, saved] = await queueUp(
    (trx) =>
      trx
        .selectFrom("otp_codes")
        .select("id")
        .where("requester_user_id", "=", userId)
        .forUpdate()
        .execute(),
    [
      start,
      () =>
        changeContact(learner.username, {
          email: newLearner("resent").email,
          phoneNo: null,
        }),
    ],
  );
  assert.equal(saved!.status, 200, JSON.stringify(saved!.body));
  assert.ok(again!.status < 500, JSON.stringify(again!.body));
  assert.equal(await liveSessions(userId), 0);
});

test("a change waits for a learner who proves their email, and neither fails", async () => {
  const { client, learner, userId } = await signedUpLearner(flow, "proves");
  const started = await client.post<{ id: string }>(
    "/v1/auth/me/contact-changes",
    { channel: "email" },
  );
  assert.equal(started.status, 200);
  const code = flow.email.lastCodeFor(learner.email);

  const [proven, saved] = await queueUp(
    (trx) =>
      trx
        .selectFrom("contact_changes")
        .select("id")
        .where("user_id", "=", userId)
        .forUpdate()
        .execute(),
    [
      () =>
        client.post(
          `/v1/auth/me/contact-changes/${started.body.data!.id}/current`,
          {
            code,
          },
        ),
      () =>
        changeContact(learner.username, {
          email: newLearner("proved").email,
          phoneNo: null,
        }),
    ],
  );
  assert.equal(saved!.status, 200, JSON.stringify(saved!.body));
  assert.ok(proven!.status < 500, JSON.stringify(proven!.body));
  assert.equal(await liveSessions(userId), 0);
});

test("team access waiting for the old email is not given to a sign-in the change refuses", async () => {
  const { learner, userId } = await signedUpLearner(flow, "invited");
  const role = await flow.database
    .selectFrom("roles")
    .select("id")
    .where("name", "=", "instructor")
    .executeTakeFirstOrThrow();
  const visitor = flow.visitor();
  const code = await visitor.requestCode(learner.email);
  const invitationId = crypto.randomUUID();
  await insertInvitation(flow.database, {
    id: invitationId,
    email: learner.email.toLowerCase(),
    kind: "preapproved",
    tokenHash: null,
    invitedBy: FLOW_ADMIN.id,
    message: null,
    expiresAt: new Date(Date.now() + 60 * 60_000),
  });
  await flow.database
    .insertInto("team_invitation_roles")
    .values({ invitation_id: invitationId, role_id: role.id })
    .execute();

  await whileAccountChanges(
    flow.database,
    userId,
    (trx) =>
      trx
        .updateTable("users")
        .set({ email: newLearner("uninvited").email })
        .where("id", "=", userId)
        .execute(),
    () => visitor.post("/v1/auth/login", { email: learner.email, code }),
  );
  const roles = await flow.database
    .selectFrom("user_roles")
    .select("role_id")
    .where("user_id", "=", userId)
    .execute();
  assert.ok(!roles.some((row) => row.role_id === role.id));
});
