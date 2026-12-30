/** From a noted event to the text that is sent, and one delivery per webhook. */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import {
  webhookMessageSchema,
  type WebhookEventType,
  type WebhookMessage,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { addEndpoint, clearWebhooks } from "./setup/flow-webhooks.ts";

const { config } = await import("../../src/config.ts");
const { prepareWebhookEvents } =
  await import("../../src/modules/outgoing-webhooks/webhook-prepare.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { database } = flow;
const errors: object[] = [];
const logger = {
  error: (details: object) => errors.push(details),
} as never;
const prepare = () => prepareWebhookEvents(database, logger);

test.beforeEach(() => clearWebhooks(database));
test.after(async () => {
  await clearWebhooks(database);
  await flow.close();
});

async function note(
  type: WebhookEventType,
  endpointIds: string[],
  values: { userId: string; courseId?: string; facts: object },
): Promise<string> {
  const { id } = await database
    .insertInto("outgoing_webhook_events")
    .values({
      event_type: type,
      dedupe_key: crypto.randomUUID(),
      endpoint_ids: endpointIds,
      user_id: values.userId,
      course_id: values.courseId ?? null,
      facts: values.facts as never,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return id;
}

async function readEvent(id: string) {
  const row = await database
    .selectFrom("outgoing_webhook_events")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  const parse = (text: string | null): WebhookMessage | null =>
    text === null ? null : webhookMessageSchema.parse(JSON.parse(text));
  return {
    row,
    message: parse(row.body),
    without: parse(row.body_without_contacts),
  };
}
const deliveriesOf = (eventId: string) =>
  database
    .selectFrom("outgoing_webhook_deliveries")
    .selectAll()
    .where("event_id", "=", eventId)
    .execute();

/** Without the event of the learner's own sign-up. */
const clearEvents = () =>
  database.deleteFrom("outgoing_webhook_events").execute();

test("every type becomes a message its schema accepts, with and without contact details", async () => {
  const endpoint = await addEndpoint(database);
  const { learner, userId } = await signedUpLearner(flow, "prepared");
  await clearEvents();
  const course = await createCourse(flow, { price: 499 });
  const section = await database
    .selectFrom("course_sections")
    .select(["id", "title"])
    .where("course_id", "=", course.id)
    .executeTakeFirstOrThrow();
  const about = { userId, courseId: course.id };
  const access = {
    enrollmentId: crypto.randomUUID(),
    kind: "new",
    source: "linked_course",
    startsAt: "2026-12-29T10:15:30.123456+00:00",
    endsAt: null,
    orderId: null,
    sectionIds: [section.id],
  };
  const payment = (amount: number, currency: string) => ({
    order: { id: crypto.randomUUID(), number: "ORD-1" },
    payment: {
      id: crypto.randomUUID(),
      amount,
      currency,
      provider: "razorpay",
      items: [{ type: "course", title: "As it was sold" }],
    },
  });
  const ids = {
    registered: await note("user.registered", [endpoint], {
      userId,
      facts: { source: "google" },
    }),
    access: await note("enrollment.created", [endpoint], {
      ...about,
      facts: access,
    }),
    inr: await note("payment.completed", [endpoint], {
      userId,
      facts: payment(49_905, "INR"),
    }),
    jpy: await note("payment.completed", [endpoint], {
      userId,
      facts: payment(500, "JPY"),
    }),
    finished: await note("course.completed", [endpoint], {
      ...about,
      facts: {},
    }),
    certificate: await note("certificate.issued", [endpoint], {
      ...about,
      facts: {
        certificate: {
          id: crypto.randomUUID(),
          code: "ABC",
          verifyUrl: "https://x.test/verify/ABC",
          issuedOn: "2026-12-29",
          nameOnCertificate: "Asha",
        },
      },
    }),
  };
  assert.equal(await prepare(), 6);
  assert.equal(await prepare(), 0);

  for (const id of Object.values(ids)) {
    const { row, message, without } = await readEvent(id);
    assert.equal(message!.id, `evt_${id.replaceAll("-", "")}`);
    assert.equal(message!.test, false);
    assert.equal(message!.data.user.email, learner.email);
    assert.equal(message!.data.user.name, learner.displayName);
    assert.equal(without!.data.user.email, null);
    assert.equal(without!.data.user.phone, null);
    assert.ok(!row.body_without_contacts!.includes(learner.email));
    assert.equal((await deliveriesOf(id)).length, 1);
  }
  const accessData = (await readEvent(ids.access)).message!.data as {
    course: { url: string; title: string };
    enrollment: { sections: string[]; wholeCourse: boolean; startsAt: string };
  };
  assert.deepEqual(accessData.enrollment.sections, [section.title]);
  assert.equal(accessData.enrollment.wholeCourse, false);
  assert.equal(accessData.enrollment.startsAt, "2026-12-29T10:15:30.123Z");
  assert.equal(accessData.course.title, course.title);
  assert.equal(
    accessData.course.url,
    `${new URL(config.WEB_URL).origin}/courses/${course.slug}/overview`,
  );
  const decimal = async (id: string) =>
    (
      (await readEvent(id)).message!.data as {
        payment: { amountDecimal: string };
      }
    ).payment.amountDecimal;
  assert.equal(await decimal(ids.inr), "499.05");
  assert.equal(await decimal(ids.jpy), "500");
});

test("someone deactivated or deleted before preparing: no contact details, no crash", async () => {
  const endpoint = await addEndpoint(database);
  const { learner, userId } = await signedUpLearner(flow, "gone");
  await database
    .updateTable("users")
    .set({ is_deleted: true })
    .where("id", "=", userId)
    .execute();
  const deactivated = await note("user.registered", [endpoint], {
    userId,
    facts: { source: "self_signup" },
  });
  const deleted = await note("course.completed", [endpoint], {
    userId: crypto.randomUUID(),
    courseId: crypto.randomUUID(),
    facts: {},
  });
  await prepare();
  const first = await readEvent(deactivated);
  assert.equal(first.message!.data.user.email, null);
  assert.ok(!first.row.body!.includes(learner.email));
  const second = await readEvent(deleted);
  assert.equal(second.message!.data.user.name, null);
  assert.equal((await deliveriesOf(deleted)).length, 1);
});

test("an event that cannot be prepared is tried 5 times, then passed by; the rest go on", async () => {
  const endpoint = await addEndpoint(database);
  const { userId } = await signedUpLearner(flow, "poison");
  const bad = await note("user.registered", [endpoint], {
    userId,
    facts: { source: "somewhere else" },
  });
  const good = await note("user.registered", [endpoint], {
    userId,
    facts: { source: "github" },
  });
  errors.length = 0;
  await prepare();
  assert.ok((await readEvent(good)).row.prepared_at);
  for (let round = 0; round < 6; round += 1) await prepare();
  const { row } = await readEvent(bad);
  assert.equal(row.prepare_tries, 5);
  assert.ok(row.prepare_failed_at);
  assert.equal(errors.length, 5);
  assert.deepEqual(await deliveriesOf(bad), []);
});

test("only for the webhooks that wanted it when it happened, and still do", async () => {
  const wanting = await addEndpoint(database);
  const later = await addEndpoint(database);
  const changed = await addEndpoint(database);
  const deleted = await addEndpoint(database);
  const off = await addEndpoint(database);
  const { userId } = await signedUpLearner(flow, "wanting");
  await clearEvents();
  const id = await note("user.registered", [wanting, changed, deleted, off], {
    userId,
    facts: { source: "self_signup" },
  });
  const path = (endpoint: string) => `/v1/webhook-endpoints/${endpoint}`;
  await admin.patch(path(changed), { eventTypes: ["payment.completed"] });
  await admin.delete(path(deleted));
  await admin.post(`${path(off)}/turn-off`);
  await prepare();
  assert.deepEqual(
    (await deliveriesOf(id)).map((row) => row.endpoint_id).sort(),
    [wanting, off].sort(),
    "one turned off after it happened keeps it waiting",
  );
  assert.ok(later);

  // Turned on again without them: also what is not prepared yet.
  const next = await note("user.registered", [off], {
    userId,
    facts: { source: "self_signup" },
  });
  await admin.post(`${path(off)}/turn-on`, { waiting: "skip" });
  await prepare();
  assert.deepEqual(await deliveriesOf(next), []);
  assert.deepEqual(
    (await deliveriesOf(id))
      .filter((row) => row.endpoint_id === off)
      .map((row) => row.status),
    ["cancelled"],
  );
});

test("two processes prepare at once: each event once", async () => {
  const endpoint = await addEndpoint(database);
  const { userId } = await signedUpLearner(flow, "atonce");
  await clearEvents();
  for (let n = 0; n < 30; n += 1) {
    await note("user.registered", [endpoint], {
      userId,
      facts: { source: "self_signup" },
    });
  }
  const taken = await Promise.all(
    Array.from({ length: 4 }, () => prepareWebhookEvents(database, logger, 20)),
  );
  let total = taken.reduce((sum, n) => sum + n, 0);
  for (let n = await prepare(); n > 0; n = await prepare()) total += n;
  assert.equal(total, 30);
  const rows = await database
    .selectFrom("outgoing_webhook_deliveries")
    .select("id")
    .execute();
  assert.equal(rows.length, 30);
});
