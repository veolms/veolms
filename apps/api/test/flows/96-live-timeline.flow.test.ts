/**
 * The staff Live page's list: one kind by time, what is over at the end, by
 * status, a page at a time, with the counts of both kinds and a meeting's own
 * picture.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  WORKSHOP_TIMELINE_PAGE_SIZE,
  type Meeting,
  type WorkshopAdmin,
  type WorkshopRegistrantsResponse,
  type WorkshopTimelineResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const guests: Awaited<ReturnType<typeof signedUpLearner>>[] = [];
for (const name of ["one", "two", "three", "four", "five", "six"]) {
  guests.push(await signedUpLearner(flow, `timeline${name}`));
}

/** In every title here: the other files share this database. */
const MARK = "tmln";
const HOUR = 60 * 60_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

async function timeline(query: string, client = admin) {
  const response = await client.get<WorkshopTimelineResponse>(
    `/v1/workshops/admin/timeline?${query}`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}
const titles = (list: WorkshopTimelineResponse) =>
  list.items.map((item) => item.title.replace(`${MARK} `, ""));

async function meet(title: string, more: Record<string, unknown> = {}) {
  const made = await admin.post<Meeting>("/v1/meetings", {
    title: `${MARK} ${title}`,
    timeZone: "Asia/Kolkata",
    notify: "app",
    ...more,
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.data!;
}

/** A draft with one session per start hour. */
async function draft(title: string, starts: number[] = []) {
  const made = await admin.post<WorkshopAdmin>("/v1/workshops/admin", {
    title: `${MARK} ${title}`,
    summary: "A live session.",
    sessions: starts.map((hours) => ({
      startsAt: at(hours),
      endsAt: at(hours + 1),
      timeZone: "Asia/Kolkata",
      delivery: "live",
    })),
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.data!.id;
}
async function publish(id: string) {
  const out = await admin.post(`/v1/workshops/admin/${id}/publish`, {
    announce: false,
  });
  assert.equal(out.status, 200, JSON.stringify(out.body));
}
async function moveSessions(id: string, hours: number) {
  await flow.database
    .updateTable("workshop_sessions")
    .set({ starts_at: new Date(at(hours)), ends_at: new Date(at(hours + 1)) })
    .where("workshop_id", "=", id)
    .execute();
}

await test("meetings: on now first, then by time, over ones last; a cancelled one is nowhere", async () => {
  const before = (await timeline("kind=meeting")).counts.meeting;
  await meet("Later one", { startsAt: at(48) });
  await meet("Sooner one", { startsAt: at(5) });
  await meet("On now");
  const over = await meet("Over by the clock", { startsAt: at(3) });
  await moveSessions(over.workshop.id, -30);
  const off = await meet("Called off", { startsAt: at(6) });
  await admin.post(`/v1/meetings/${off.workshop.id}/cancel`);
  // Its room was ended, though its planned end is hours away.
  const ended = await meet("Ended early");
  await flow.database
    .updateTable("workshop_sessions")
    .set({ live_state: "ended" })
    .where("workshop_id", "=", ended.workshop.id)
    .execute();

  const list = await timeline(`kind=meeting&search=${MARK}`);
  assert.deepEqual(titles(list), [
    "On now",
    "Sooner one",
    "Later one",
    "Ended early",
    "Over by the clock",
  ]);
  assert.equal(list.items[0]!.session?.state, "live");
  assert.equal(list.items[3]!.session?.state, "ended");
  assert.equal(list.total, 5);
  assert.equal(list.nextOffset, null);
  assert.deepEqual(list.counts.meeting, {
    ...before,
    live: before.live + 1,
    upcoming: before.upcoming + 2,
    ended: before.ended + 2,
  });
});

await test("workshops: a draft stands at its day, one without a day comes after, over and cancelled ones last", async () => {
  const before = (await timeline("kind=workshop")).counts;
  const twoDays = await draft("Two days", [-50, 20]);
  await publish(twoDays);
  await draft("Draft with a day", [10]);
  await draft("Draft without a day");
  await draft("Draft whose day has passed", [-20]);
  const past = await draft("Past", [2]);
  await publish(past);
  await moveSessions(past, -40);
  const cancelled = await draft("Cancelled", [30]);
  await publish(cancelled);
  const off = await admin.post(`/v1/workshops/admin/${cancelled}/cancel`, {
    reason: "The host is unwell.",
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));

  const list = await timeline(`kind=workshop&search=${MARK}`);
  assert.deepEqual(titles(list).slice(0, 2), ["Draft with a day", "Two days"]);
  assert.deepEqual(titles(list).slice(2, 4).sort(), [
    "Draft whose day has passed",
    "Draft without a day",
  ]);
  assert.deepEqual(titles(list).slice(4), ["Cancelled", "Past"]);
  const two = list.items[1]!;
  assert.equal(two.sessionCount, 2);
  assert.ok(Date.parse(two.session!.startsAt) > Date.now(), "the day to come");
  assert.equal(
    list.items.find((item) => item.title === `${MARK} Draft without a day`)
      ?.session,
    null,
  );
  assert.deepEqual(list.counts, {
    ...before,
    workshop: {
      ...before.workshop,
      upcoming: before.workshop.upcoming + 1,
      draft: before.workshop.draft + 3,
      ended: before.workshop.ended + 1,
      cancelled: before.workshop.cancelled + 1,
    },
  });
});

await test("the status picks one, several or all but some, and the counts stay whole", async () => {
  await meet("Starts soon", { startsAt: at(0.2) });
  const meetings = `kind=meeting&search=${MARK}`;
  const all = await timeline(meetings);
  const pick = async (query: string) => {
    const list = await timeline(query);
    assert.equal(list.total, list.items.length);
    assert.deepEqual(list.counts, all.counts);
    return titles(list);
  };
  assert.deepEqual(await pick(`${meetings}&status=soon`), ["Starts soon"]);
  assert.deepEqual(await pick(`${meetings}&status=ended,live`), [
    "On now",
    "Ended early",
    "Over by the clock",
  ]);
  assert.deepEqual(
    await pick(`${meetings}&status=ended,live&statusMode=exclude`),
    ["Starts soon", "Sooner one", "Later one"],
  );
  const workshops = `kind=workshop&search=${MARK}`;
  assert.deepEqual(await pick(`${workshops}&status=cancelled`), ["Cancelled"]);
  assert.deepEqual(await pick(`${workshops}&status=upcoming`), ["Two days"]);
  assert.equal((await pick(`${workshops}&status=draft`)).length, 3);
  const wrong = await admin.get(
    "/v1/workshops/admin/timeline?kind=meeting&status=nonsense",
  );
  assert.equal(wrong.status, 400);
});

await test("the list tells how many guests a meeting has, never who they are", async () => {
  await meet("Full house", {
    startsAt: at(7),
    inviteeUserIds: guests.map((guest) => guest.userId),
  });
  const list = await timeline("kind=meeting&search=full%20house");
  assert.equal(list.items[0]!.invitedCount, guests.length);
  for (const guest of guests) {
    assert.ok(!JSON.stringify(list).includes(guest.userId));
    assert.ok(!JSON.stringify(list).includes(guest.learner.email));
  }
});

await test("without the right to read workshops nobody gets the list or its guests", async () => {
  const path = "/v1/workshops/admin/timeline?kind=meeting";
  const guest = guests[1]!;
  const refused = await guest.client.get(path);
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.ok(!JSON.stringify(refused.body).includes("Full house"));
  const stranger = await flow.visitor().get(path);
  assert.equal(stranger.status, 401);

  // Staff with another right only are refused too; with this one, not.
  for (const [permission, status] of [
    ["coupon.read", 403],
    ["workshop.read", 200],
  ] as const) {
    const role = await admin.post<{ id: string }>("/v1/team/roles", {
      name: `Timeline ${status}`,
      permissions: [permission],
    });
    assert.ok(role.status < 300, JSON.stringify(role.body));
    const given = await admin.put(`/v1/team/members/${guest.userId}/roles`, {
      roleIds: [role.body.data!.id],
    });
    assert.equal(given.status, 200, JSON.stringify(given.body));
    assert.equal((await guest.client.get(path)).status, status, permission);
  }
  // Reading is not changing.
  const made = await guest.client.post("/v1/meetings", {
    timeZone: "Asia/Kolkata",
  });
  assert.equal(made.status, 403);
});

await test("an open meeting gives its guests' emails to staff who manage workshops only", async () => {
  const [reader, ...invited] = [guests[2]!, guests[3]!, guests[4]!];
  const invitedIds = invited.map((guest) => guest.userId);
  const made = await meet("Emails", {
    startsAt: at(60),
    inviteeUserIds: invitedIds,
  });
  const path = `/v1/meetings/${made.workshop.id}`;
  const rows = await flow.database
    .selectFrom("users")
    .select(["id", "email"])
    .where("id", "in", invitedIds)
    .execute();
  assert.equal(rows.length, 2);

  const managed = await admin.get<Meeting>(path);
  assert.equal(managed.status, 200, JSON.stringify(managed.body));
  for (const { id, email } of rows) {
    const guest = managed.body.data!.invitees.find((one) => one.userId === id);
    assert.ok(email);
    assert.equal(guest?.email, email);
  }

  /** Looks through the whole answer, names included. */
  const hidesAddresses = (answer: unknown) => {
    const text = JSON.stringify(answer).toLowerCase();
    for (const { email } of rows)
      assert.ok(!text.includes(email!.toLowerCase()), text);
  };
  const learner = await reader.client.get(path);
  assert.equal(learner.status, 403);
  hidesAddresses(learner.body);
  const stranger = await flow.visitor().get(path);
  assert.equal(stranger.status, 401);
  hidesAddresses(stranger.body);

  const role = await admin.post<{ id: string }>("/v1/team/roles", {
    name: "Emails reader",
    permissions: ["workshop.read"],
  });
  assert.ok(role.status < 300, JSON.stringify(role.body));
  const given = await admin.put(`/v1/team/members/${reader.userId}/roles`, {
    roleIds: [role.body.data!.id],
  });
  assert.equal(given.status, 200, JSON.stringify(given.body));
  const read = await reader.client.get<Meeting>(path);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.equal(read.body.data!.invitees.length, 2);
  for (const guest of read.body.data!.invitees)
    assert.ok(!("email" in guest), JSON.stringify(guest));
  hidesAddresses(read.body);
  // The list never has them, for whoever manages too.
  hidesAddresses(await timeline(`kind=meeting&search=${MARK}%20Emails`));
});

await test("a workshop's people by how they came in: each way, all but some, with a search and over pages", async () => {
  const id = await draft("Ways in", [70]);
  const path = `/v1/workshops/admin/${id}/registrants`;
  // One file, so all of them have the same time.
  const rows = Array.from({ length: 70 }, (_, index) => ({
    email: `tmlnway${index}.${Date.now()}@flow.test`,
    name: `Way ${index < 60 ? "Anna" : "Bela"} ${index}`,
  }));
  const imported = await admin.post(`${path}/import`, {
    rows,
    createAccounts: true,
  });
  assert.ok(imported.status < 300, JSON.stringify(imported.body));
  // 55 stay added by staff; Anna 55 to 59 signed up, five Belas came by the
  // course and five paid.
  const ways = { free: [55, 60], course: [60, 65], order: [65, 70] } as const;
  for (const [source, [from, to]] of Object.entries(ways))
    await flow.database
      .updateTable("workshop_registrations")
      .set({ source: source as keyof typeof ways })
      .where("workshop_id", "=", id)
      .where("user_id", "in", (eb) =>
        eb
          .selectFrom("users")
          .select("id")
          .where(
            "email",
            "in",
            rows.slice(from, to).map((row) => row.email),
          ),
      )
      .execute();
  const people = async (query = "") => {
    const answer = await admin.get<WorkshopRegistrantsResponse>(
      `${path}?${query}`,
    );
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body.data!;
  };
  /** Every page, to its end. */
  const all = async (query: string) => {
    const found = await people(query);
    const items = [...found.items];
    for (let page = 2; items.length < found.total; page += 1) {
      const next = await people(`${query}&page=${page}`);
      assert.ok(next.items.length > 0, "a page before the total is empty");
      items.push(...next.items);
    }
    assert.equal(new Set(items.map((item) => item.userId)).size, found.total);
    return { ...found, items };
  };

  const everybody = { free: 5, order: 5, admin: 55, course: 5 };
  const list = await all("");
  assert.equal(list.total, 70);
  assert.deepEqual(list.sources, everybody);
  for (const [source, count] of Object.entries(everybody)) {
    const some = await all(`source=${source}`);
    assert.equal(some.total, count, source);
    assert.ok(some.items.every((item) => item.source === source));
    // The numbers beside the choices stay.
    assert.deepEqual(some.sources, everybody);
    const others = await all(`source=${source}&sourceMode=exclude`);
    assert.equal(others.total, 70 - count, source);
    assert.ok(others.items.every((item) => item.source !== source));
  }
  assert.equal((await all("source=order,course")).total, 10);
  assert.equal((await all("source=order,course&sourceMode=exclude")).total, 60);

  const annas = await all("search=Way%20Anna&source=admin");
  assert.equal(annas.total, 55);
  assert.deepEqual(annas.sources, { free: 5, order: 0, admin: 55, course: 0 });
  assert.equal((await all("search=Way%20Bela&source=admin")).total, 0);

  assert.equal((await admin.get(`${path}?source=nothing`)).status, 400);
  const refused = await guests[4]!.client.get(`${path}?source=order`);
  assert.equal(refused.status, 403);
  assert.ok(!JSON.stringify(refused.body).includes("tmlnway"));
  assert.equal((await flow.visitor().get(path)).status, 401);
});

await test("search finds the title, the host and the course, and takes % as typed", async () => {
  const course = await createCourse(flow, { title: "Streams in depth" });
  const id = await draft("Practice day", [12]);
  const linked = await admin.patch(`/v1/workshops/admin/${id}`, {
    courseId: course.id,
  });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  assert.deepEqual(
    titles(await timeline("kind=workshop&search=streams%20in")),
    ["Practice day"],
  );
  const all = await timeline("kind=meeting");
  const { name } = all.items[0]!.host;
  const hosted = await timeline(
    `kind=meeting&search=${encodeURIComponent(name)}`,
  );
  assert.ok(hosted.items.some((item) => item.title.startsWith(MARK)));
  const none = await timeline("kind=meeting&search=%25");
  assert.equal(none.total, 0);
  assert.deepEqual(none.counts, all.counts);
});

await test("a meeting gets its own picture and goes back to the default; only its maker changes it", async () => {
  const coverUrl = "https://cdn.example.com/pictures/meeting.webp";
  const meeting = await meet("With a picture", { startsAt: at(9), coverUrl });
  assert.equal(meeting.workshop.coverUrl, coverUrl);
  const path = `/v1/meetings/${meeting.workshop.id}`;
  const renamed = await admin.patch<Meeting>(path, { title: "Still pictured" });
  assert.equal(renamed.body.data?.workshop.coverUrl, coverUrl);
  const back = await admin.patch<Meeting>(path, {
    coverUrl: null,
    coverMediaId: null,
  });
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.data?.workshop.coverUrl, null);

  await flow.database
    .updateTable("workshops")
    .set({ created_by: guests[2]!.userId, host_user_id: guests[2]!.userId })
    .where("id", "=", meeting.workshop.id)
    .execute();
  const refused = await admin.patch(path, { coverUrl });
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
});

await test("a long list comes in pages, none twice and none left out", async () => {
  const more = WORKSHOP_TIMELINE_PAGE_SIZE + 3;
  const [host] = (await timeline("kind=workshop")).items;
  await flow.database
    .insertInto("workshops")
    .values(
      Array.from({ length: more }, (_, n) => ({
        id: crypto.randomUUID(),
        slug: `paged-${n}`,
        title: `Paged ${n}`,
        host_user_id: host!.host.userId,
        created_by: host!.host.userId,
        currency: "INR",
        resources: "[]",
      })),
    )
    .execute();
  const first = await timeline("kind=workshop&search=paged");
  assert.equal(first.items.length, WORKSHOP_TIMELINE_PAGE_SIZE);
  assert.equal(first.total, more);
  assert.equal(first.nextOffset, WORKSHOP_TIMELINE_PAGE_SIZE);
  const second = await timeline(
    `kind=workshop&search=paged&offset=${first.nextOffset}`,
  );
  assert.equal(second.nextOffset, null);
  const ids = [...first.items, ...second.items].map((item) => item.id);
  assert.equal(new Set(ids).size, more);
});

await flow.close();
