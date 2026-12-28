import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test, type TestContext } from "node:test";
import type {
  HomeFestiveResponse,
  HomePageSettingsResponse,
} from "@veolms/contracts";
import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

/**
 * Where a team permission stops (security audit, 27 Nov 2026):
 * - changing contact details reaches learners, not team members;
 * - a home-page upload cannot be a lesson's video.
 * And the festive offer on the home page: visitors get the festival and year
 * an admin saved, and only who may change the home page saves them.
 */
const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

/** A team member whose custom role holds just `permissionKeys`. */
async function teamMemberWith(permissionKeys: string[], label: string) {
  const account = await signedUpLearner(flow, label);
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `${label}_${Date.now()}` })
    .execute();
  for (const key of permissionKeys) {
    const permission = await flow.database
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", key)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("role_permissions")
      .values({
        role_id: roleId,
        permission_id: permission.id,
        effect: "allow",
      })
      .execute();
  }
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: account.userId, role_id: roleId })
    .execute();
  // A new sign-in, so the session carries the role.
  const client = flow.visitor();
  await client.signIn(account.learner.email);
  return { ...account, client };
}

await test("a support role changes a learner's email, never a team member's or an admin's", async () => {
  const support = await teamMemberWith(
    ["student.read", "student.contact.update"],
    "contacthelp",
  );
  const learner = await signedUpLearner(flow, "plainlearner");

  const forLearner = await support.client.patch(
    `/v1/students/${learner.learner.username}/contact`,
    { email: `moved.${Date.now()}@flow.test`, phoneNo: null },
  );
  assert.equal(forLearner.status, 200, JSON.stringify(forLearner.body.error));

  // The admin is enrolled in a course, as owners testing their site are, so
  // the students list finds them.
  const course = await createCourse(flow, { pricing: "free" });
  await admin.post("/v1/checkout/orders", {
    items: [{ itemType: "course", courseId: course.id }],
  });
  const adminProfile = await flow.database
    .selectFrom("users")
    .select(["username", "email"])
    .where("id", "=", FLOW_ADMIN.id)
    .executeTakeFirstOrThrow();
  const forAdmin = await support.client.patch(
    `/v1/students/${adminProfile.username}/contact`,
    { email: "attacker@flow.test", phoneNo: null },
  );
  assert.equal(forAdmin.status, 403, JSON.stringify(forAdmin.body));
  const after = await flow.database
    .selectFrom("users")
    .select("email")
    .where("id", "=", FLOW_ADMIN.id)
    .executeTakeFirstOrThrow();
  assert.equal(
    after.email,
    adminProfile.email,
    "the admin's email is untouched",
  );

  // Another team member is protected the same way.
  const teammate = await teamMemberWith(["student.read"], "teammate");
  const forTeammate = await support.client.patch(
    `/v1/students/${teammate.learner.username}/contact`,
    { email: "attacker2@flow.test", phoneNo: null },
  );
  assert.equal(forTeammate.status, 403);

  // An admin still can.
  const byAdmin = await admin.patch(
    `/v1/students/${teammate.learner.username}/contact`,
    { email: `teammate.${Date.now()}@flow.test`, phoneNo: null },
  );
  assert.equal(byAdmin.status, 200, JSON.stringify(byAdmin.body.error));
});

await test("a lesson's video cannot be put on the public home page as an upload", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 999 });
  const lesson = await flow.database
    .selectFrom("course_lessons")
    .select("content_media_id")
    .where("id", "=", course.lessons[1]!.id)
    .executeTakeFirstOrThrow();
  assert.ok(lesson.content_media_id, "the paid lesson has a video");

  const current = await admin.get<{ settings: Record<string, unknown> }>(
    "/v1/home/page-settings",
  );
  assert.equal(current.status, 200);
  const settings =
    (current.body.data as { settings?: Record<string, unknown> }).settings ??
    (current.body.data as Record<string, unknown>);
  const saved = await admin.put("/v1/home/page-settings", {
    ...settings,
    heroVideo: {
      source: "upload",
      mediaId: lesson.content_media_id,
      fileName: "lesson.mp4",
    },
  });
  assert.equal(saved.status, 400, JSON.stringify(saved.body));
  assert.equal(saved.body.error?.code, "HERO_VIDEO_INVALID");
});

/** The home page settings, put back once test `t` ends, passed or failed. */
async function homePageSettings(t: TestContext) {
  const current = await admin.get<HomePageSettingsResponse>(
    "/v1/home/page-settings",
  );
  assert.equal(current.status, 200, JSON.stringify(current.body.error));
  const { settings } = current.body.data!;
  t.after(() => admin.put("/v1/home/page-settings", settings));
  return settings;
}

await test("the home page's search texts are saved, kept by a save without them, and cleared", async (t) => {
  const settings = await homePageSettings(t);
  const save = (search?: { title: string; description: string }) =>
    admin.put<HomePageSettingsResponse>("/v1/home/page-settings", {
      ...settings,
      search,
    });
  const read = async () =>
    (await flow.visitor().get("/v1/home/search-text")).body.data;
  const none = { title: "", description: "" };
  assert.deepEqual(await read(), none);

  const search = { title: "t".repeat(70), description: "d".repeat(200) };
  assert.equal((await save(search)).status, 200);
  assert.deepEqual(await read(), search);
  for (const long of [
    { ...search, title: "t".repeat(71) },
    { ...search, description: "d".repeat(201) },
  ]) {
    assert.equal((await save(long)).status, 400);
  }
  // As a website without the fields saves.
  assert.equal((await save()).status, 200);
  assert.deepEqual(await read(), search);
  // The guest page is as websites from before the fields expect it.
  const guest = await flow
    .visitor()
    .get<Record<string, unknown>>("/v1/home/guest-page");
  assert.equal(guest.status, 200);
  assert.ok(!("search" in guest.body.data!));

  // Cleared, the document is one an older API can read.
  const cleared = await save({ title: " ", description: "" });
  assert.ok(!("search" in cleared.body.data!.settings));
  assert.deepEqual(await read(), none);
});

await test("a home page save from an out-of-date copy is refused", async (t) => {
  const settings = await homePageSettings(t);
  const save = (headline: string, expectedUpdatedAt?: string | null) =>
    admin.put<HomePageSettingsResponse>("/v1/home/page-settings", {
      ...settings,
      hero: { ...settings.hero, headline },
      ...(expectedUpdatedAt !== undefined ? { expectedUpdatedAt } : {}),
    });
  const first = await save("Read by two tabs");
  const readAt = first.body.data!.updatedAt;
  const second = await save("Saved by the other tab", readAt);
  assert.equal(second.status, 200, JSON.stringify(second.body.error));

  for (const stale of [readAt, null]) {
    const refused = await save("From the old tab", stale);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.error?.code, "HOME_PAGE_CHANGED");
  }
  const now = await admin.get<HomePageSettingsResponse>(
    "/v1/home/page-settings",
  );
  assert.equal(now.body.data!.settings.hero.headline, "Saved by the other tab");
});

await test("two home page saves within one millisecond are still two versions", async (t) => {
  const settings = await homePageSettings(t);
  const { saveHomePageSettings } =
    await import("../../src/modules/home/home-page.repository.ts");
  // One transaction has one time, so both saves are written at the same one.
  const [first, second] = await flow.database
    .transaction()
    .execute(async (trx) => [
      await saveHomePageSettings(trx, { settings, updatedBy: null }),
      await saveHomePageSettings(trx, { settings, updatedBy: null }),
    ]);
  assert.ok(second!.updatedAt.getTime() > first!.updatedAt.getTime());
});

/**
 * Sends the requests in turn while the settings table takes no writes, so
 * each has arrived before the one ahead of it is saved.
 */
async function whileWritesWait<T>(...requests: (() => Promise<T>)[]) {
  const sent: Promise<T>[] = [];
  await flow.database.transaction().execute(async (trx) => {
    await sql`lock table home_page_settings in exclusive mode`.execute(trx);
    for (const request of requests) {
      sent.push(request());
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  });
  return await Promise.all(sent);
}

await test("of two home page saves at the same moment one is refused", async (t) => {
  const settings = await homePageSettings(t);
  const save = (headline: string, expectedUpdatedAt: string | null) => () =>
    admin.put<HomePageSettingsResponse>("/v1/home/page-settings", {
      ...settings,
      hero: { ...settings.hero, headline },
      expectedUpdatedAt,
    });
  const read = async () =>
    (await admin.get<HomePageSettingsResponse>("/v1/home/page-settings")).body
      .data!;
  const bothFrom = async (readAt: string | null) => {
    const [first, second] = await whileWritesWait(
      save("First", readAt),
      save("Second", readAt),
    );
    assert.equal(first!.status, 200, JSON.stringify(first!.body.error));
    assert.equal(second!.body.error?.code, "HOME_PAGE_CHANGED");
    assert.equal((await read()).settings.hero.headline, "First");
  };

  await bothFrom((await read()).updatedAt);
  // And the first save of all, when there is nothing to hold on to yet.
  await flow.database.deleteFrom("home_page_settings").execute();
  await bothFrom(null);
});

await test("a discussion hidden while the home page is saved stays hidden", async (t) => {
  const settings = await homePageSettings(t);
  const hide = (threadId: string) => () =>
    admin.post(`/v1/home/page-settings/discussions/${threadId}`, {
      action: "hide",
    });
  const read = async () =>
    (await admin.get<HomePageSettingsResponse>("/v1/home/page-settings")).body
      .data!;
  const hidden = async () =>
    (await read()).settings.discussions.hiddenThreadIds;

  const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
  for (const answer of await whileWritesWait(hide(first), hide(second))) {
    assert.equal(answer.status, 200, JSON.stringify(answer.body.error));
  }
  assert.deepEqual((await hidden()).slice(-2), [first, second], "both kept");

  // Adding reads the comment first, within the same turn.
  const unknown = await admin.post(
    `/v1/home/page-settings/discussions/${crypto.randomUUID()}`,
    { action: "add" },
  );
  assert.equal(unknown.body.error?.code, "DISCUSSION_NOT_PUBLIC");

  const third = crypto.randomUUID();
  const { updatedAt } = await read();
  const [, saved] = await whileWritesWait(hide(third), () =>
    admin.put("/v1/home/page-settings", {
      ...settings,
      expectedUpdatedAt: updatedAt,
    }),
  );
  assert.equal(saved!.status, 409, JSON.stringify(saved!.body));
  assert.ok((await hidden()).includes(third), "the older copy did not win");
});

/** The festive offer a visitor who has just arrived is given. */
async function festiveOffer() {
  const shown = await flow
    .visitor()
    .get<HomeFestiveResponse>("/v1/home/festive");
  assert.equal(shown.status, 200, JSON.stringify(shown.body.error));
  return shown.body.data!;
}

await test("the festival and year an admin saves are what visitors are shown", async (t) => {
  const before = await homePageSettings(t);
  const save = (festive: Record<string, unknown>) =>
    admin.put("/v1/home/page-settings", {
      ...before,
      festive: {
        ...before.festive,
        enabled: true,
        greeting: "Happy New Year",
        couponCode: "FLOWSALE",
        ...festive,
      },
    });

  for (const festive of [
    { theme: "diwali", year: null, greeting: "Happy Diwali" },
    { theme: "christmas", year: null, greeting: "Merry Christmas" },
    { theme: "new-year", year: null, greeting: "Happy New Year" },
    { theme: "new-year", year: 2031, greeting: "Happy New Year" },
  ]) {
    const saved = await save(festive);
    assert.equal(saved.status, 200, JSON.stringify(saved.body.error));
    const shown = await festiveOffer();
    assert.equal(shown.enabled, true);
    assert.equal(shown.couponCode, "FLOWSALE");
    assert.equal(shown.theme, festive.theme);
    assert.equal(shown.year, festive.year);
    assert.equal(shown.greeting, festive.greeting);
  }

  // What cannot be drawn is refused, and the offer stays as it was.
  for (const [field, wrong] of [
    ["theme", { theme: "holi" }],
    ["year", { theme: "new-year", year: 1999 }],
    ["year", { theme: "new-year", year: 2100 }],
    ["year", { theme: "new-year", year: 2027.5 }],
  ] as const) {
    const refused = await save(wrong);
    assert.equal(refused.status, 400, JSON.stringify(wrong));
    const { issues } = refused.body.error as { issues?: { path: string }[] };
    assert.deepEqual(
      issues?.map((issue) => issue.path),
      [`/festive/${field}`],
      "refused for this field alone",
    );
  }
  const kept = await festiveOffer();
  assert.equal(kept.theme, "new-year");
  assert.equal(kept.year, 2031);
});

await test("an offer saved before there was a festival to choose is still shown, as Diwali", async (t) => {
  const before = await homePageSettings(t);
  const saved = await admin.put("/v1/home/page-settings", {
    ...before,
    festive: {
      ...before.festive,
      enabled: true,
      greeting: "Happy Diwali",
      couponCode: "OLDSALE",
      theme: "christmas",
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body.error));
  await flow.database
    .updateTable("home_page_settings")
    .set({
      settings: sql`settings #- '{festive,theme}' #- '{festive,year}'`,
    })
    .execute();

  // Another API process, which has not read the settings yet.
  const restarted = await startFlowApp();
  try {
    const shown = await restarted
      .visitor()
      .get<HomeFestiveResponse>("/v1/home/festive");
    assert.equal(shown.status, 200, JSON.stringify(shown.body.error));
    assert.equal(shown.body.data!.couponCode, "OLDSALE");
    assert.equal(shown.body.data!.theme, "diwali");
    assert.equal(shown.body.data!.year, null);
  } finally {
    await restarted.close();
  }
});

await test("a role that only reads the settings cannot change the festival, nor can a learner", async (t) => {
  const before = await homePageSettings(t);
  const change = {
    ...before,
    festive: {
      ...before.festive,
      enabled: true,
      greeting: "Merry Christmas",
      couponCode: "CHANGED",
    },
  };

  const reader = await teamMemberWith(["platform.settings.read"], "readsonly");
  assert.equal(
    (await reader.client.get("/v1/home/page-settings")).status,
    200,
    "the settings can be read",
  );
  const byReader = await reader.client.put("/v1/home/page-settings", change);
  assert.equal(byReader.status, 403, JSON.stringify(byReader.body));

  const learner = await signedUpLearner(flow, "festivelearner");
  const byLearner = await learner.client.put("/v1/home/page-settings", change);
  assert.equal(byLearner.status, 403, JSON.stringify(byLearner.body));

  assert.notEqual((await festiveOffer()).couponCode, "CHANGED");

  // The permission to change the home page is enough.
  const editor = await teamMemberWith(["platform.homepage.update"], "festive");
  const byEditor = await editor.client.put("/v1/home/page-settings", change);
  assert.equal(byEditor.status, 200, JSON.stringify(byEditor.body.error));
  assert.equal((await festiveOffer()).couponCode, "CHANGED");
});

await flow.close();
