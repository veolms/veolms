/** `user.registered` is recorded for every way a learner's account is made. */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { sql } from "kysely";

import {
  newLearner,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  addEndpoint,
  clearWebhooks,
  recordedEvents,
  whileRecordingFails,
} from "./setup/flow-webhooks.ts";

const { config } = await import("../../src/config.ts");
const { webhookRecordingErrors } =
  await import("../../src/modules/outgoing-webhooks/webhook-events.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { database } = flow;
await clearWebhooks(database);
test.after(async () => {
  await clearWebhooks(database);
  await flow.close();
});

const registered = (userId: string) =>
  recordedEvents<{ source: string }>(database, "user.registered", userId);
const userIdOf = async (email: string) =>
  (
    await database
      .selectFrom("users")
      .select("id")
      .where("email", "=", email)
      .executeTakeFirstOrThrow()
  ).id;

test("nothing is recorded while no webhook wants it", async () => {
  await addEndpoint(database, { eventTypes: ["payment.completed"] });
  await addEndpoint(database, { state: "off" });
  const { userId } = await signedUpLearner(flow, "nobody");
  assert.deepEqual(await registered(userId), []);
});

test("signing up, Google, GitHub and staff each record one, with its source", async () => {
  const wanting = await addEndpoint(database, {
    eventTypes: ["user.registered"],
  });
  const held = await addEndpoint(database, { state: "held" });

  const { userId } = await signedUpLearner(flow, "self");
  const [event, ...more] = await registered(userId);
  assert.equal(more.length, 0);
  assert.deepEqual(event!.facts, { source: "self_signup" });
  assert.deepEqual(
    [...event!.endpoint_ids].sort(),
    [wanting, held].sort(),
    "a held webhook goes on collecting, an off one does not",
  );
  assert.ok(Math.abs(event!.occurred_at.getTime() - Date.now()) < 60_000);

  for (const provider of ["google", "github"] as const) {
    const { email } = newLearner(provider);
    const profile =
      provider === "google"
        ? { sub: email, email, email_verified: true, name: "Made Up" }
        : { id: email, login: "madeup", name: "Made Up" };
    const visitor = flow.visitor();
    const redirectUri = `${new URL(config.WEB_URL).origin}/oauth/callback`;
    const started = await visitor.post<{ url: string }>("/v1/auth/oauth/url", {
      provider,
      redirectUri,
    });
    const state = new URL(started.body.data!.url).searchParams.get("state");
    const fetchMock = mock.method(
      globalThis,
      "fetch",
      async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("token")) return Response.json({ access_token: "a" });
        if (url.endsWith("/user/emails"))
          return Response.json([{ email, primary: true, verified: true }]);
        return Response.json(profile);
      },
    );
    try {
      const signedIn = await visitor.post("/v1/auth/oauth/login", {
        provider,
        code: "code",
        state,
        redirectUri,
      });
      assert.ok(signedIn.status < 300, JSON.stringify(signedIn.body));
    } finally {
      fetchMock.mock.restore();
    }
    const events = await registered(await userIdOf(email));
    assert.deepEqual(
      events.map((item) => item.facts),
      [{ source: provider }],
    );
  }

  const added = newLearner("added");
  const made = await admin.post("/v1/students", {
    displayName: added.displayName,
    email: added.email,
  });
  assert.equal(made.status, 201);
  assert.deepEqual(
    (await registered(await userIdOf(added.email))).map((item) => item.facts),
    [{ source: "added_by_staff" }],
  );
});

test("a TA account is not a new learner", async () => {
  const main = await signedUpLearner(flow, "tamain");
  const { email } = newLearner("ta");
  const made = await admin.post("/v1/team/ta-accounts", {
    mainUserId: main.userId,
    email,
  });
  assert.ok(made.status < 300, JSON.stringify(made.body));
  assert.deepEqual(await registered(await userIdOf(email)), []);
});

test("a sign-up that is undone leaves no event", async () => {
  const before = await database
    .selectFrom("outgoing_webhook_events")
    .select("id")
    .execute();
  const { email, displayName } = newLearner("undone");
  await sql`
    create or replace function flow_refuse_commit() returns trigger
    language plpgsql as $$ begin raise exception 'flow: undone'; end $$
  `.execute(database);
  // Refused at the commit, after the event was written.
  await sql`
    create constraint trigger flow_refuse_commit after insert on users
      deferrable initially deferred
      for each row execute function flow_refuse_commit()
  `.execute(database);
  try {
    const made = await admin.post("/v1/students", { displayName, email });
    assert.equal(made.status, 500);
  } finally {
    await sql`drop trigger flow_refuse_commit on users`.execute(database);
  }
  const after = await database
    .selectFrom("outgoing_webhook_events")
    .select("id")
    .execute();
  assert.equal(after.length, before.length);
});

test("when recording fails the sign-up succeeds, and the failure is logged and counted", async () => {
  const logged = mock.method(console, "error", () => undefined);
  const before = webhookRecordingErrors();
  try {
    await whileRecordingFails(database, async () => {
      const { userId } = await signedUpLearner(flow, "unrecorded");
      assert.deepEqual(await registered(userId), []);
      assert.equal(webhookRecordingErrors(), before + 1);
      assert.ok(
        JSON.stringify(logged.mock.calls.at(-1)?.arguments).includes(
          `user.registered:${userId}`,
        ),
      );
    });
  } finally {
    logged.mock.restore();
  }
});

test("the off switch: nothing is recorded", async () => {
  const settings = config as { OUTGOING_WEBHOOKS_ENABLED: boolean };
  settings.OUTGOING_WEBHOOKS_ENABLED = false;
  try {
    const { userId } = await signedUpLearner(flow, "switchedoff");
    assert.deepEqual(await registered(userId), []);
  } finally {
    settings.OUTGOING_WEBHOOKS_ENABLED = true;
  }
});
