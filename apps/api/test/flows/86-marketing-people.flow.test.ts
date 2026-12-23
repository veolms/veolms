/**
 * Who a campaign goes to: courses in and out, students picked one by one,
 * people from outside in lists that are checked before they are saved; the
 * preview of all of them; what an outsider gets, and how they stop it. And
 * the academy's own email templates.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import type {
  CheckMarketingPeopleResponse,
  MarketingAudiencePreviewResponse,
  MarketingEmail,
  MarketingEmailListResponse,
  MarketingEmailTemplate,
  MarketingEmailTemplatesResponse,
  MarketingLeadsResponse,
  MarketingList,
  MarketingListPeopleResponse,
  MarketingListsResponse,
  MarketingRecipientsResponse,
} from "@veolms/contracts";

import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowResponse,
} from "./setup/flow-app.ts";

const { config } = await import("../../src/config.ts");
const { createMarketingSender } =
  await import("../../src/modules/marketing/marketing-sender.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const course = await createCourse(flow, {
  title: "People Flow Course",
  pricing: "free",
});
const other = await createCourse(flow, {
  title: "Other People Flow Course",
  pricing: "free",
});
const asha = await signedUpLearner(flow, "people_asha");
const ravi = await signedUpLearner(flow, "people_ravi");
const meera = await signedUpLearner(flow, "people_meera");
for (const [person, of] of [
  [asha, course],
  [ravi, course],
  [ravi, other],
] as const) {
  assert.equal((await enrollForFree(person.client, of)).status, 200);
}
const run = randomUUID().slice(0, 8);
const outsider = (name: string) => `${name}-${run}@outside.test`;

function ok<T>(response: FlowResponse<T>): T {
  assert.equal(response.status, 200, JSON.stringify(response.body.error));
  return response.body.data as T;
}

const bought = { type: "bought", courseIds: [course.id] };
const nobody = { type: "none" };

const preview = async (audience: object, extra: object = {}) =>
  ok(
    await admin.post<MarketingAudiencePreviewResponse>(
      "/v1/marketing/audience/preview",
      { audience: { excludeCourseIds: [], ...audience }, ...extra },
    ),
  );
const userIds = (found: MarketingAudiencePreviewResponse) =>
  found.people.map((person) => person.userId).sort();

const makeList = async (people: object[], extra: object = {}) =>
  await admin.post<MarketingList>("/v1/marketing/lists", {
    name: `Webinar ${run}`,
    source: "csv",
    agreed: true,
    people,
    ...extra,
  });

async function sendTo(audience: object): Promise<string> {
  const email = ok(
    await admin.post<MarketingEmail>("/v1/marketing/emails", {
      name: "Hello outside",
      description: "To people we met",
      template: "launch",
      audience: { excludeCourseIds: [], ...audience },
    }),
  );
  assert.equal(email.name, "Hello outside");
  assert.equal(email.description, "To people we met");
  ok(
    await admin.patch(`/v1/marketing/emails/${email.id}`, {
      subject: "Hi {first_name}",
    }),
  );
  ok(
    await admin.post(`/v1/marketing/emails/${email.id}/schedule`, {
      sendAt: null,
    }),
  );
  return email.id;
}

async function deliver() {
  const sender = createMarketingSender({
    database: flow.database,
    email: flow.email,
    logger: flow.app.log,
    config,
  });
  await sender.prepare();
  await sender.send({ budget: 50, isPaused: () => false, pause: () => {} });
}

const recipients = async (emailId: string, query = "") =>
  ok(
    await admin.get<MarketingRecipientsResponse>(
      `/v1/marketing/emails/${emailId}/recipients${query}`,
    ),
  );

await test("courses, picked students and exclusions together make the audience", async () => {
  const both = await preview({ segment: bought });
  assert.equal(both.canGetIt, 2);
  assert.deepEqual(userIds(both), [asha.userId, ravi.userId].sort());

  // Everyone with this course, but not those with the other one.
  assert.deepEqual(
    userIds(await preview({ segment: bought, excludeCourseIds: [other.id] })),
    [asha.userId],
  );
  // Only these two by hand; one of them left out again.
  assert.deepEqual(
    userIds(
      await preview({
        segment: nobody,
        userIds: [meera.userId, ravi.userId],
        excludeUserIds: [ravi.userId],
      }),
    ),
    [meera.userId],
  );
  // A course and one more by hand, nobody twice.
  assert.equal(
    (await preview({ segment: bought, userIds: [asha.userId, meera.userId] }))
      .canGetIt,
    3,
  );
});

await test("the preview is searched and read in pages", async () => {
  const audience = { segment: bought, userIds: [meera.userId] };
  const first = await preview(audience, { limit: 2 });
  assert.equal(first.people.length, 2);
  assert.equal(first.nextOffset, 2);
  const second = await preview(audience, { limit: 2, offset: 2 });
  assert.equal(second.nextOffset, null);
  assert.equal(
    new Set([...userIds(first), ...userIds(second)]).size,
    3,
    "each person is on one page",
  );
  const found = await preview(audience, { search: ravi.learner.email });
  assert.deepEqual(userIds(found), [ravi.userId]);
  assert.equal(found.canGetIt, 3, "a search does not change the numbers");
  assert.equal((await preview(audience, { search: "%" })).people.length, 0);
});

await test("rows are checked before anything is saved", async () => {
  await flow.database
    .insertInto("email_suppressions")
    .values({
      email: outsider("gone"),
      reason: "hard_bounce",
      source: "test",
    } as never)
    .execute();
  const checked = ok(
    await admin.post<CheckMarketingPeopleResponse>(
      "/v1/marketing/lists/check",
      {
        people: [
          { name: "Nina", email: outsider("nina"), phone: "98765 00001" },
          { name: "Nina again", email: outsider("NINA") },
          { name: "Asha", email: asha.learner.email },
          { name: "Gone", email: outsider("gone") },
          { name: "Typo", email: "typo@", phone: "12" },
          { name: "Nothing" },
        ],
      },
    ),
  );
  assert.equal(checked.ready, 3);
  assert.equal(checked.withEmail, 3);
  assert.equal(checked.withPhone, 1);
  assert.deepEqual(checked.rows, [
    { index: 1, ready: false, notes: ["duplicate"] },
    { index: 2, ready: true, notes: ["student"] },
    { index: 3, ready: true, notes: ["bounced"] },
    { index: 4, ready: false, notes: ["bad_email", "bad_phone"] },
    { index: 5, ready: false, notes: ["no_contact"] },
  ]);
  assert.equal(
    ok(await admin.get<MarketingListsResponse>("/v1/marketing/lists")).lists
      .length,
    0,
  );
  // Somebody has to say that these people agreed.
  assert.equal(
    (await makeList([{ email: outsider("nina") }], { agreed: false })).status,
    400,
  );
});

await test("someone from outside gets the email, and can stop it without an account", async () => {
  const list = ok(
    await makeList([
      { name: "Nina Rao", email: outsider("nina") },
      { name: "Omar", email: outsider("omar") },
      { name: "Asha from the webinar", email: asha.learner.email },
      { name: "Gone", email: outsider("gone") },
    ]),
  );
  assert.equal(list.people, 4);
  const audience = { segment: nobody, listIds: [list.id] };
  const seen = await preview(audience);
  assert.equal(seen.canGetIt, 3);
  assert.deepEqual(seen.leftOut, [{ reason: "bounced", count: 1 }]);
  const account = seen.people.find((person) => person.userId === asha.userId);
  assert.ok(account?.personId, "a student in the list is that student");
  assert.deepEqual(
    (await preview(audience, { show: "left_out" })).people.map(
      (person) => person.name,
    ),
    ["Gone"],
  );

  const emailId = await sendTo(audience);
  // Omar asks to be taken off before it goes.
  const people = ok(
    await admin.get<MarketingListPeopleResponse>(
      `/v1/marketing/lists/${list.id}/people?search=omar`,
    ),
  ).people;
  assert.equal(people.length, 1);
  ok(
    await admin.delete(
      `/v1/marketing/lists/${list.id}/people/${people[0]!.id}`,
    ),
  );
  await deliver();

  const to = flow.email.sent.map((mail) => mail.to);
  assert.ok(to.includes(outsider("nina")));
  assert.ok(!to.includes(outsider("omar")));
  const mail = flow.email.sent.find((sent) => sent.to === outsider("nina"))!;
  assert.equal(mail.subject, "Hi Nina");
  assert.match(mail.text, /you agreed to hear from/u);
  const listed = await recipients(emailId, "?search=nina");
  assert.equal(listed.total, 1);
  assert.equal(listed.recipients[0]!.userId, null);
  assert.equal(listed.recipients[0]!.name, "Nina Rao");
  assert.equal(
    (await recipients(emailId, "?filter=skipped")).recipients[0]!.error,
    "Taken off the list",
  );

  // She reads it and taps, so she is a lead.
  const click = mail.text.match(/\/v1\/email\/c\/[\w.-]+/u)![0];
  assert.equal((await flow.visitor().get(click)).status, 302);
  const leads = ok(
    await admin.get<MarketingLeadsResponse>(
      "/v1/marketing/leads?days=7&search=nina%20rao",
    ),
  );
  assert.equal(leads.leads.length, 1);
  assert.equal(leads.leads[0]!.userId, null);
  assert.equal(leads.leads[0]!.contact, outsider("nina"));
  assert.equal(
    ok(
      await admin.get<MarketingLeadsResponse>(
        "/v1/marketing/leads?days=7&search=omar",
      ),
    ).leads.length,
    0,
  );
  // "Follow up" reaches her too.
  assert.equal(
    (await preview({ segment: { type: "leads", days: 7 } }, { search: "nina" }))
      .people.length,
    1,
  );

  const stop = mail.text
    .match(/\/v1\/email\/unsubscribe\/[^"\s]+/u)![0]
    .replaceAll("&amp;", "&");
  assert.equal((await flow.visitor().get(stop)).status, 200);
  assert.equal((await flow.visitor().post(stop)).status, 200);
  const after = await preview(audience);
  assert.deepEqual(after.leftOut.map((row) => row.reason).sort(), [
    "bounced",
    "unsubscribed",
  ]);
  assert.equal((await recipients(emailId, "?filter=unsubscribed")).total, 1);
});

await test("lists are added to, searched, renamed and deleted", async () => {
  const list = ok(await makeList([{ email: outsider("one") }]));
  const added = await admin.post<MarketingList>(
    `/v1/marketing/lists/${list.id}/people`,
    {
      agreed: true,
      people: [{ email: outsider("one") }, { email: outsider("two") }],
    },
  );
  assert.equal(ok(added).people, 2);
  assert.equal(
    (
      await admin.post(`/v1/marketing/lists/${list.id}/people`, {
        agreed: true,
        people: [{ email: outsider("two") }],
      })
    ).status,
    409,
  );
  ok(
    await admin.patch(`/v1/marketing/lists/${list.id}`, {
      name: `Fair ${run}`,
    }),
  );
  const found = ok(
    await admin.get<MarketingListsResponse>(`/v1/marketing/lists?search=fair`),
  );
  assert.deepEqual(
    found.lists.map((row) => row.name),
    [`Fair ${run}`],
  );
  ok(await admin.delete(`/v1/marketing/lists/${list.id}`));
  assert.equal((await admin.get(`/v1/marketing/lists/${list.id}`)).status, 404);
  assert.equal(
    (await preview({ segment: nobody, listIds: [list.id] })).canGetIt,
    0,
  );
});

await test("only staff with marketing.manage reach lists and templates", async () => {
  for (const path of ["lists", "email-templates"]) {
    assert.equal((await asha.client.get(`/v1/marketing/${path}`)).status, 403);
    assert.equal(
      (await flow.visitor().get(`/v1/marketing/${path}`)).status,
      401,
    );
  }
});

const TEMPLATES = "/v1/marketing/email-templates";

await test("templates are made, found, changed, copied and deleted; emails keep theirs", async () => {
  const make = async (body: object) =>
    ok(await admin.post<MarketingEmailTemplate>(TEMPLATES, body));
  const first = await make({
    name: `Diwali ${run}`,
    from: { type: "ready", key: "offer" },
  });
  assert.ok(first.blocks.length > 0);
  const changed = ok(
    await admin.patch<MarketingEmailTemplate>(`${TEMPLATES}/${first.id}`, {
      subject: "Lights and offers",
    }),
  );
  assert.equal(changed.subject, "Lights and offers");
  const copy = await make({ from: { type: "template", id: first.id } });
  assert.equal(copy.name, `Diwali ${run} (copy)`);
  assert.equal(copy.subject, "Lights and offers");

  const list = async (query: string) =>
    ok(
      await admin.get<MarketingEmailTemplatesResponse>(`${TEMPLATES}?${query}`),
    );
  assert.equal((await list(`search=${run}`)).templates.length, 2);
  assert.equal((await list("search=lights")).templates.length, 2);
  const page = await list(`search=${run}&limit=1&sort=name`);
  assert.equal(page.templates[0]!.id, first.id);
  assert.equal(page.nextOffset, 1);

  // A campaign from it keeps its own copy.
  const email = ok(
    await admin.post<MarketingEmail>("/v1/marketing/emails", {
      name: `From template ${run}`,
      templateId: first.id,
    }),
  );
  assert.equal(email.subject, "Lights and offers");
  ok(await admin.delete(`${TEMPLATES}/${first.id}`));
  assert.equal((await admin.get(`${TEMPLATES}/${first.id}`)).status, 404);
  assert.equal(
    ok(await admin.get<MarketingEmail>(`/v1/marketing/emails/${email.id}`))
      .blocks.length,
    first.blocks.length,
  );
  assert.equal(
    (
      await admin.post("/v1/marketing/emails", {
        name: "Too late",
        templateId: first.id,
      })
    ).status,
    404,
  );

  // An automation's email, saved for next time.
  const automation = ok(
    await admin.post<MarketingEmail>("/v1/marketing/automations/welcome/email"),
  );
  const saved = await make({
    name: `My welcome ${run}`,
    from: { type: "email", id: automation.id },
  });
  assert.deepEqual(saved.blocks, automation.blocks);
});

await test("campaigns are searched, filtered and read in pages", async () => {
  const list = async (query: string) =>
    ok(
      await admin.get<MarketingEmailListResponse>(
        `/v1/marketing/emails?${query}`,
      ),
    );
  assert.equal(
    (await list(`search=From%20template%20${run}`)).emails.length,
    1,
  );
  const drafts = await list("status=draft&limit=100");
  assert.ok(drafts.emails.every((email) => email.status === "draft"));
  const first = await list("limit=1");
  const second = await list(`limit=1&cursor=${first.nextCursor}`);
  assert.notEqual(first.emails[0]!.id, second.emails[0]!.id);
});

await flow.close();
