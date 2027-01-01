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

/** In every title and search here: the other files share this database. */
const MARK = `tmln${Date.now().toString(36)}`;
const HOUR = 60 * 60_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

async function timeline(query: string, client = admin) {
  const response = await client.get<WorkshopTimelineResponse>(
    `/v1/workshops/admin/timeline?${query}`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}
const titles = (list: WorkshopTimelineResponse, mark = "") =>
  list.items.map((item) => item.title.replace(`${MARK} ${mark}`, ""));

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

/** What the first and the status test look at: one of each state. */
async function someMeetings(mark: string) {
  await meet(`${mark} Later one`, { startsAt: at(48) });
  await meet(`${mark} Sooner one`, { startsAt: at(5) });
  await meet(`${mark} On now`);
  const over = await meet(`${mark} Over by the clock`, { startsAt: at(3) });
  await moveSessions(over.workshop.id, -30);
  // Its room was ended, though its planned end is hours away.
  const ended = await meet(`${mark} Ended early`);
  await flow.database
    .updateTable("workshop_sessions")
    .set({ live_state: "ended" })
    .where("workshop_id", "=", ended.workshop.id)
    .execute();
}
async function cancelledWorkshop(title: string) {
  const id = await draft(title, [30]);
  await publish(id);
  const off = await admin.post(`/v1/workshops/admin/${id}/cancel`, {
    reason: "The host is unwell.",
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));
}

await test("meetings: on now first, then by time, over ones last; a cancelled one is nowhere", async () => {
  const before = (await timeline("kind=meeting")).counts.meeting;
  await someMeetings("order");
  const off = await meet("order Called off", { startsAt: at(6) });
  await admin.post(`/v1/meetings/${off.workshop.id}/cancel`);

  const list = await timeline(`kind=meeting&search=${MARK}%20order`);
  assert.deepEqual(titles(list, "order "), [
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
  const twoDays = await draft("days Two days", [-50, 20]);
  await publish(twoDays);
  await draft("days Draft with a day", [10]);
  await draft("days Draft without a day");
  await draft("days Draft whose day has passed", [-20]);
  const past = await draft("days Past", [2]);
  await publish(past);
  await moveSessions(past, -40);
  await cancelledWorkshop("days Cancelled");

  const list = await timeline(`kind=workshop&search=${MARK}%20days`);
  assert.deepEqual(titles(list, "days ").slice(0, 2), [
    "Draft with a day",
    "Two days",
  ]);
  assert.deepEqual(titles(list, "days ").slice(2, 4).sort(), [
    "Draft whose day has passed",
    "Draft without a day",
  ]);
  assert.deepEqual(titles(list, "days ").slice(4), ["Cancelled", "Past"]);
  const two = list.items[1]!;
  assert.equal(two.sessionCount, 2);
  assert.ok(Date.parse(two.session!.startsAt) > Date.now(), "the day to come");
  assert.equal(
    list.items.find((item) => item.title === `${MARK} days Draft without a day`)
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
  await someMeetings("state");
  await meet("state Starts soon", { startsAt: at(0.2) });
  const twoDays = await draft("state Two days", [-50, 20]);
  await publish(twoDays);
  for (const name of ["One", "Two", "Three"]) await draft(`state ${name}`);
  await cancelledWorkshop("state Cancelled");
  const meetings = `kind=meeting&search=${MARK}%20state`;
  const all = await timeline(meetings);
  const pick = async (query: string) => {
    const list = await timeline(query);
    assert.equal(list.total, list.items.length);
    assert.deepEqual(list.counts, all.counts);
    return titles(list, "state ");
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
  const workshops = `kind=workshop&search=${MARK}%20state`;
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
  const list = await timeline(`kind=meeting&search=${MARK}%20full%20house`);
  assert.equal(list.items[0]!.invitedCount, guests.length);
  for (const guest of guests) {
    assert.ok(!JSON.stringify(list).includes(guest.userId));
    assert.ok(!JSON.stringify(list).includes(guest.learner.email));
  }
});

await test("without the right to read workshops nobody gets the list or its guests", async () => {
  const path = "/v1/workshops/admin/timeline?kind=meeting";
  const guest = guests[1]!;
  await meet("Private house", { startsAt: at(8) });
  const refused = await guest.client.get(path);
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.ok(!JSON.stringify(refused.body).includes("Private house"));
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

  // The two answers with everybody who is in follow the same rule.
  const people = (id: string) => `/v1/workshops/admin/${id}/registrants`;
  const id = made.workshop.id;
  const listed = async (client: typeof admin, query = "", of = id) => {
    const answer = await client.get<WorkshopRegistrantsResponse>(
      `${people(of)}${query}`,
    );
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body.data!.items;
  };
  const file = async (client: typeof admin, of = id) => {
    const answer = await client.get(`${people(of)}.csv`);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return String(answer.body.raw ?? "");
  };
  const emails = rows.map(({ email }) => email!).sort();
  const seen = await listed(reader.client);
  assert.deepEqual(
    seen.map((person) => person.email),
    [null, null],
  );
  hidesAddresses(seen);
  const theirs = await file(reader.client);
  assert.match(theirs, /^Name,Username,Email,/u);
  assert.equal(theirs.trim().split("\r\n").length, 3);
  hidesAddresses(theirs);
  // Nor can an address be guessed by searching for it.
  const guess = `?search=${encodeURIComponent(emails[0]!)}`;
  assert.equal((await listed(reader.client, guess)).length, 0);

  assert.deepEqual(
    (await listed(admin)).map((person) => person.email).sort(),
    emails,
  );
  assert.equal((await listed(admin, guess)).length, 1);
  const whole = await file(admin);
  for (const email of emails) assert.ok(whole.includes(email), whole);

  // An ordinary workshop keeps them for whoever may read it.
  const own = await draft("Emails of a workshop", [60]);
  const added = await admin.post(people(own), { email: emails[0] });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.deepEqual(
    (await listed(reader.client, guess, own)).map((one) => one.email),
    [emails[0]],
  );
  assert.ok((await file(reader.client, own)).includes(emails[0]!));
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
  const course = await createCourse(flow, {
    title: `${MARK} Streams in depth`,
  });
  const id = await draft("Practice day", [12]);
  const linked = await admin.patch(`/v1/workshops/admin/${id}`, {
    courseId: course.id,
  });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  assert.deepEqual(
    titles(await timeline(`kind=workshop&search=${MARK}%20streams%20in`)),
    ["Practice day"],
  );
  const { workshop } = await meet("Hosted", { startsAt: at(13) });
  const { userId } = guests[5]!;
  await flow.database
    .updateTable("users")
    .set({ display_name: `${MARK} Speaker` })
    .where("id", "=", userId)
    .execute();
  await flow.database
    .updateTable("workshops")
    .set({ host_user_id: userId })
    .where("id", "=", workshop.id)
    .execute();
  const all = await timeline("kind=meeting");
  assert.deepEqual(
    titles(await timeline(`kind=meeting&search=${MARK}%20speaker`)),
    ["Hosted"],
  );
  const none = await timeline(`kind=meeting&search=${MARK}%25`);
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
  const { host } = (await meet("Paged host")).workshop;
  await flow.database
    .insertInto("workshops")
    .values(
      Array.from({ length: more }, (_, n) => ({
        id: crypto.randomUUID(),
        slug: `${MARK}-paged-${n}`,
        title: `${MARK} Paged ${n}`,
        host_user_id: host.userId,
        created_by: host.userId,
        currency: "INR",
        resources: "[]",
      })),
    )
    .execute();
  const first = await timeline(`kind=workshop&search=${MARK}%20paged`);
  assert.equal(first.items.length, WORKSHOP_TIMELINE_PAGE_SIZE);
  assert.equal(first.total, more);
  assert.equal(first.nextOffset, WORKSHOP_TIMELINE_PAGE_SIZE);
  const second = await timeline(
    `kind=workshop&search=${MARK}%20paged&offset=${first.nextOffset}`,
  );
  assert.equal(second.nextOffset, null);
  const ids = [...first.items, ...second.items].map((item) => item.id);
  assert.equal(new Set(ids).size, more);
});

await test("a room its host opened early is what the workshop stands at, and only our own room counts as opened", async () => {
  const id = await draft("early Opened", [2, 5]);
  await publish(id);
  const days = await flow.database
    .selectFrom("workshop_sessions")
    .select("id")
    .where("workshop_id", "=", id)
    .orderBy("starts_at")
    .execute();
  // The later day's host has opened the room; the first is still to come.
  await flow.database
    .updateTable("workshop_sessions")
    .set({ live_state: "live" })
    .where("id", "=", days[1]!.id)
    .execute();
  const query = `kind=workshop&search=${MARK}%20early`;
  const opened = await timeline(query);
  assert.equal(opened.items[0]!.session?.id, days[1]!.id);
  assert.equal(opened.items[0]!.session?.state, "live");
  assert.equal((await timeline(`${query}&status=live`)).total, 1);

  // Moved to a link elsewhere, what the room was no longer counts.
  await flow.database
    .updateTable("workshop_sessions")
    .set({ delivery: "external" })
    .where("id", "=", days[1]!.id)
    .execute();
  const moved = await timeline(query);
  assert.equal(moved.items[0]!.session?.id, days[0]!.id);
  assert.equal((await timeline(`${query}&status=live`)).total, 0);
  assert.equal((await timeline(`${query}&status=upcoming`)).total, 1);

  // A single day of that kind: not running before its time either.
  await flow.database
    .deleteFrom("workshop_sessions")
    .where("id", "=", days[0]!.id)
    .execute();
  assert.equal((await timeline(`${query}&status=live`)).total, 0);
  assert.equal((await timeline(`${query}&status=upcoming`)).total, 1);
});

await test("a save of the days is refused when they are no longer what its form read", async () => {
  const id = await draft("days Two editors", [48]);
  const path = `/v1/workshops/admin/${id}`;
  const read = async () =>
    (await admin.get<WorkshopAdmin>(path)).body.data!.sessions;
  const save = (title: string, sessionsBefore?: unknown) =>
    read().then(([day]) =>
      admin.patch<WorkshopAdmin>(path, {
        summary: title,
        sessions: [
          {
            id: day!.id,
            startsAt: day!.startsAt,
            endsAt: day!.endsAt,
            timeZone: day!.timeZone,
            delivery: "external",
            joinUrl: "https://meet.example.com/days",
            title,
          },
        ],
        ...(sessionsBefore ? { sessionsBefore } : {}),
      }),
    );
  const both = await read();
  const first = await save("First", both);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  // The second editor read the days before that; nothing of theirs is saved.
  const second = await save("Second", both);
  assert.equal(second.status, 409, JSON.stringify(second.body));
  assert.equal(second.body.error?.code, "WORKSHOP_DAYS_CHANGED");
  const after = (await admin.get<WorkshopAdmin>(path)).body.data!;
  assert.equal(after.summary, "First");
  assert.deepEqual(
    after.sessions.map((day) => day.title),
    ["First"],
  );
  // Read again it goes through, a meeting link included.
  assert.equal((await save("Second", after.sessions)).status, 200);
  // Without what was read, a save replaces the days as before.
  assert.equal((await save("Third")).status, 200);
});

await flow.close();
