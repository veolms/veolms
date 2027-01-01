/**
 * What an AI app may change in workshops, classes and meetings. A draft
 * changes at once; what learners see, pay or are told waits for the click.
 */
import {
  createMeetingRequestSchema,
  createWorkshopRequestSchema,
  updateMeetingRequestSchema,
  updateWorkshopRequestSchema,
  WORKSHOP_REGISTRANTS_PAGE_SIZE,
  workshopSessionAdminSchema,
  type Meeting,
  type UpdateWorkshopRequest,
  type WorkshopAdmin,
  type WorkshopAdminListResponse,
  type WorkshopPublishCheck,
  type WorkshopRegistrant,
  type WorkshopRegistrantsResponse,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { queryOf } from "../tools/read-job.ts";
import { learnerCodeSchema } from "../tools/learner-codes.ts";
import type { Learner } from "../tools/learner-codes.repository.ts";
import { defineAction, type LookContext } from "./action.ts";
import { EXAMPLE, id } from "./course-looks.ts";

const refuse = (code: string, message: string, status = 409) =>
  new AppError(status, code, message);

const common = {
  door: "team_change",
  permission: "workshop.manage",
  platformWide: true,
} as const;
const asked = { ...common, mode: "confirm" } as const;
const proven = { ...asked, proof: true } as const;
const ofWorkshop = z.strictObject({ workshopId: id });
const example = { workshopId: EXAMPLE };
const CODE = "L-K7QF2M";
const pathTo = (workshopId: string, rest = "") =>
  `/workshops/admin/${workshopId}${rest}`;

const anyNow = async ({ api }: LookContext, workshopId: string) =>
  (await api.get(pathTo(workshopId))) as WorkshopAdmin;
async function workshopNow(context: LookContext, workshopId: string) {
  const found = await anyNow(context, workshopId);
  if (found.kind === "meeting")
    throw refuse(
      "IS_A_MEETING",
      "This is a meeting. meeting_edit and meeting_invite_staff change it.",
    );
  return found;
}
const whenOf = (workshop: WorkshopAdmin) =>
  workshop.sessions.map(({ startsAt, endsAt, timeZone }) => ({
    startsAt,
    endsAt,
    timeZone,
  }));
/** What must stay the same until the click. */
const stateOf = ({ status, updatedAt }: WorkshopAdmin) => ({
  status,
  updatedAt,
});

/** Who the workshop's own notices go to, by the rule of `audienceOf`. */
const toldOf = (old: WorkshopAdmin): string =>
  old.courseId
    ? `every learner of "${old.courseTitle}"`
    : old.priceMinor
      ? "everyone registered"
      : "every learner";

/* ---------------------------------------------------------- workshops */

/** A class as an app gives it: a field left out stays as it is stored. The
 * app is never given the join link, so it cannot send it back. */
const session = z.strictObject({
  sessionId: id.optional(),
  title: z.string().trim().max(160).nullable().optional(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  timeZone: createMeetingRequestSchema.shape.timeZone,
  joinUrl: z.url().max(2048).nullable().optional(),
  passcode: z.string().trim().max(64).nullable().optional(),
  delivery: workshopSessionAdminSchema.shape.delivery.optional(),
});
const sessions = z.array(session).max(30).optional();
type SessionInput = z.infer<typeof session>;

const withStored = (
  given: readonly SessionInput[],
  stored: WorkshopAdmin["sessions"],
): NonNullable<UpdateWorkshopRequest["sessions"]> =>
  given.map(({ sessionId, ...fields }) => {
    const old = stored.find((one) => one.id === sessionId);
    if (sessionId && !old)
      throw refuse("NOT_FOUND", "This workshop has no such class.", 404);
    return {
      ...(old && {
        id: old.id,
        title: old.title,
        joinUrl: old.joinUrl,
        passcode: old.passcode,
        delivery: old.delivery,
        liveSeatCap: old.liveSeatCap,
        liveStreamMode: old.liveStreamMode,
        liveRecord: old.liveRecord,
      }),
      ...Object.fromEntries(
        Object.entries(fields).filter(([, value]) => value !== undefined),
      ),
      startsAt: fields.startsAt,
      endsAt: fields.endsAt,
      timeZone: fields.timeZone,
    };
  });

const notHere = {
  priceMinor: true,
  currency: true,
  sessions: true,
} as const;

/** The longest text the list can be searched by; a title may be longer. */
const SEARCH_CHARS = 120;
/** Those with exactly this title.
 * shortcut: two sent at the same moment both get through; take a onceKey if
 * that ever happens. */
const titled = async (
  { api }: LookContext,
  tab: "drafts" | "meetings",
  title: string,
) =>
  (
    (await api.get(
      `/workshops/admin${queryOf({ tab, search: title.slice(0, SEARCH_CHARS) })}`,
    )) as WorkshopAdminListResponse
  ).items.filter((one) => one.title === title);

const workshopAdd = defineAction({
  ...common,
  mode: "change",
  action: "workshop_add",
  does: "Make a workshop as a draft. workshop_price sets a price; without one it is free.",
  example: { title: "Timers in depth" },
  input: createWorkshopRequestSchema.omit(notHere).extend({ sessions }),
  look: async (context, { title }) => {
    if ((await titled(context, "drafts", title)).length)
      throw refuse(
        "ALREADY_THERE",
        "There is a draft with this title. workshop_edit changes it.",
      );
    return { says: "Make a workshop" };
  },
  calls: ({ sessions: given, ...body }) => [
    {
      method: "POST",
      path: "/workshops/admin",
      body: { ...body, sessions: given && withStored(given, []) },
    },
  ],
});

const workshopEdit = defineAction({
  ...common,
  mode: "live",
  action: "workshop_edit",
  does: "Change a workshop. sessions is the whole new list of its classes: one left out is deleted, a field left out of a class stays as it is. Only a draft changes at once.",
  example: { ...example, title: "Timers, all of it" },
  input: ofWorkshop
    .extend({
      ...updateWorkshopRequestSchema.omit(notHere).shape,
      sessions,
    })
    .refine(
      (input) => Object.values(input).filter((v) => v !== undefined).length > 1,
      "Say what to change.",
    ),
  look: async (context, { workshopId, sessions: given, ...fields }) => {
    const old = await workshopNow(context, workshopId);
    for (const key of ["title", "summary", "description"] as const)
      if (fields[key] !== undefined)
        await context.services.assertShownWhole(old[key]);
    if (fields.resources)
      for (const { title, url } of old.resources)
        await context.services.assertShownWhole(`${title} ${url}`);
    const classes = given && withStored(given, old.sessions);
    const dropped = classes
      ? old.sessions.filter(
          (one) => !classes.some((kept) => kept.id === one.id),
        ).length
      : 0;
    return {
      says: `Change the workshop "${old.title}"`,
      // A cancelled one is still open to learners.
      live: old.status !== "draft" || dropped > 0,
      before: {
        ...stateOf(old),
        title: old.title,
        slug: old.slug,
        summary: old.summary,
        description: old.description,
        coverMediaId: old.coverMediaId,
        coverUrl: old.coverUrl,
        hostUserId: old.host.userId,
        courseId: old.courseId,
        capacity: old.capacity,
        resources: old.resources,
        sessions: withStored(
          old.sessions.map(({ id: sessionId, startsAt, endsAt, timeZone }) => ({
            sessionId,
            startsAt,
            endsAt,
            timeZone,
          })),
          old.sessions,
        ),
      },
      after: { ...fields, ...(classes ? { sessions: classes } : {}) },
      warning: [
        old.status === "draft" ? "" : "Learners see it at once.",
        old.status === "published"
          ? `When a class moves, ${toldOf(old)} is told by email.`
          : "",
        fields.courseId !== undefined && fields.courseId !== old.courseId
          ? "Another course means other learners may join, and some no longer."
          : "",
        dropped ? `Classes that are deleted: ${dropped}.` : "",
      ]
        .join(" ")
        .trim(),
    };
  },
  calls: ({ workshopId, sessions: given, ...fields }, { after }) => [
    {
      method: "PATCH",
      path: pathTo(workshopId),
      body: { ...fields, ...(given ? { sessions: after!.sessions } : {}) },
    },
  ],
});

const workshopPrice = defineAction({
  ...proven,
  action: "workshop_price",
  does: "Set what a workshop costs, in paise or cents; null makes it free. Who paid already keeps their seat.",
  example: { ...example, priceMinor: 49_900 },
  input: ofWorkshop.extend({
    priceMinor: createWorkshopRequestSchema.shape.priceMinor.unwrap(),
    currency: createWorkshopRequestSchema.shape.currency,
  }),
  look: async (context, { workshopId, priceMinor, currency }) => {
    const old = await workshopNow(context, workshopId);
    return {
      says: `Change the price of the workshop "${old.title}"`,
      before: {
        ...stateOf(old),
        priceMinor: old.priceMinor,
        currency: old.currency,
      },
      after: { priceMinor, currency: currency ?? old.currency },
      warning:
        priceMinor && !old.priceMinor && !old.courseId
          ? "Learners without a seat can no longer join without paying."
          : undefined,
    };
  },
  calls: ({ workshopId, ...body }) => [
    { method: "PATCH", path: pathTo(workshopId), body },
  ],
});

/** Who the first publishing emails: the same rule as the workshop service. */
function emailedBy(old: WorkshopAdmin, announce: boolean | undefined): string {
  if (old.publishedAt || announce === false) return "nobody";
  if (old.courseId) return `every learner of "${old.courseTitle}"`;
  return !old.priceMinor || announce ? "every learner" : "nobody";
}

const workshopPublish = defineAction({
  ...asked,
  action: "workshop_publish",
  does: "Publish a workshop. The first time, learners are emailed: a course's own, or all for a free one; for a paid one only with announce true. announce false emails nobody.",
  example: { ...example, announce: true },
  input: ofWorkshop.extend({ announce: z.boolean().optional() }),
  look: async (context, { workshopId, announce }) => {
    const old = await workshopNow(context, workshopId);
    if (old.status !== "draft")
      throw refuse("NOT_A_DRAFT", `This workshop is ${old.status}.`);
    const check = (await context.api.get(
      pathTo(workshopId, "/publish-check"),
    )) as WorkshopPublishCheck;
    if (!check.canPublish)
      throw refuse(
        "WORKSHOP_NOT_READY",
        check.issues.map((issue) => issue.message).join(" "),
      );
    return {
      says: `Publish the workshop "${old.title}"`,
      before: stateOf(old),
      after: {
        status: "published",
        emailed: emailedBy(old, announce),
        // A draft is edited without a click, so all of it is shown here.
        summary: old.summary,
        description: old.description,
        host: old.host.name,
        capacity: old.capacity,
        resources: old.resources,
        priceMinor: old.priceMinor,
        currency: old.currency,
        classes: old.sessions.map(
          ({ startsAt, endsAt, timeZone, delivery, joinUrl }) => ({
            startsAt,
            endsAt,
            timeZone,
            delivery,
            joinUrl,
          }),
        ),
      },
    };
  },
  calls: ({ workshopId, announce }) => [
    {
      method: "POST",
      path: pathTo(workshopId, "/publish"),
      body: { announce },
    },
  ],
});

const workshopUnpublish = defineAction({
  ...asked,
  action: "workshop_unpublish",
  does: "Make a published workshop a draft again: learners no longer see it.",
  example,
  input: ofWorkshop,
  look: async (context, { workshopId }) => {
    const old = await workshopNow(context, workshopId);
    if (old.status !== "published")
      throw refuse("NOT_PUBLISHED", "This workshop is not published.");
    return {
      says: `Take the workshop "${old.title}" offline`,
      before: stateOf(old),
      after: { status: "draft" },
      warning: `${old.registrationCount} people have a seat. Nobody is told, and no money goes back.`,
    };
  },
  calls: ({ workshopId }) => [
    { method: "POST", path: pathTo(workshopId, "/unpublish") },
  ],
});

const workshopEmail = defineAction({
  ...asked,
  action: "workshop_email",
  does: "Email a published workshop's details to who is registered, or to every learner.",
  example: { ...example, audience: "registered" as const },
  input: ofWorkshop.extend({ audience: z.enum(["registered", "all"]) }),
  look: async (context, { workshopId, audience }) => {
    const old = await workshopNow(context, workshopId);
    if (old.status !== "published")
      throw refuse("NOT_PUBLISHED", "Publish the workshop first.");
    const to =
      audience === "all"
        ? "every learner"
        : old.courseId
          ? `every learner of "${old.courseTitle}"`
          : "who is registered";
    return {
      says: `Email ${to} about the workshop "${old.title}"`,
      before: stateOf(old),
      after: { emailed: to, summary: old.summary, classes: whenOf(old) },
    };
  },
  calls: ({ workshopId, audience }) => [
    {
      method: "POST",
      path: pathTo(workshopId, "/email-learners"),
      body: { audience },
    },
  ],
  failure: ([answer]) =>
    (answer as { queued: boolean }).queued
      ? undefined
      : "Not sent: these learners were emailed about it a few minutes ago.",
});

/* -------------------------------------------------------- registrants */

async function registrantsOf(
  { api }: LookContext,
  workshopId: string,
): Promise<WorkshopRegistrant[]> {
  const found: WorkshopRegistrant[] = [];
  let total = 1;
  for (
    let page = 1;
    (page - 1) * WORKSHOP_REGISTRANTS_PAGE_SIZE < total;
    page += 1
  ) {
    const answer = (await api.get(
      pathTo(workshopId, `/registrants?page=${page}`),
    )) as WorkshopRegistrantsResponse;
    found.push(...answer.items);
    ({ total } = answer);
  }
  return found;
}

const workshopCancel = defineAction({
  ...proven,
  removes: true,
  action: "workshop_cancel",
  does: "Cancel a workshop for good. Everyone registered reads the reason. refundPaid pays back who paid.",
  example: { ...example, reason: "The teacher is ill", refundPaid: true },
  input: ofWorkshop.extend({
    reason: z.string().trim().min(3).max(500),
    refundPaid: z.boolean().optional(),
  }),
  look: async (context, { workshopId, reason, refundPaid }) => {
    const old = await workshopNow(context, workshopId);
    if (old.status === "cancelled")
      throw refuse("WORKSHOP_CANCELLED", "This workshop is cancelled already.");
    const people = await registrantsOf(context, workshopId);
    const paid = people.filter((one) => one.source === "order").length;
    return {
      says: `Cancel the workshop "${old.title}"`,
      before: { ...stateOf(old), paidSeats: paid },
      after: {
        status: "cancelled",
        reason,
        registered: people.length,
        refunds: refundPaid ? paid : 0,
      },
      warning: [
        "A cancelled workshop cannot be published again.",
        old.status === "published"
          ? `The reason goes by email to ${toldOf(old)}.`
          : "Nobody is told: it is not published.",
        paid && !refundPaid
          ? `${paid} people paid, and no money goes back to them.`
          : "",
        paid && refundPaid
          ? "A refund that fails is not shown here: look at the orders after."
          : "",
      ]
        .join(" ")
        .trim(),
    };
  },
  calls: ({ workshopId, ...body }) => [
    { method: "POST", path: pathTo(workshopId, "/cancel"), body },
  ],
});

const workshopDelete = defineAction({
  ...proven,
  removes: true,
  action: "workshop_delete",
  does: "Delete a workshop that is a draft or cancelled.",
  example,
  input: ofWorkshop,
  look: async (context, { workshopId }) => {
    const old = await workshopNow(context, workshopId);
    if (old.status === "published")
      throw refuse(
        "WORKSHOP_PUBLISHED",
        "Take it offline or cancel it before deleting it.",
      );
    const people = await registrantsOf(context, workshopId);
    const paid = people.filter((one) => one.source === "order").length;
    return {
      says: `Delete the workshop "${old.title}"`,
      before: { ...stateOf(old), registered: people.length, paidSeats: paid },
      after: { status: "deleted", seatsLost: people.length },
      warning: `This cannot be undone, and nobody is told.${
        paid ? ` ${paid} people paid, and no money goes back to them.` : ""
      }`,
    };
  },
  calls: ({ workshopId }) => [{ method: "DELETE", path: pathTo(workshopId) }],
});

const workshopRecording = defineAction({
  ...asked,
  action: "workshop_recording",
  does: "Give a class its recording, a video of this person's files, or take it off with null. A course's workshop gets it as a lesson, in sectionId if given. Learners are told.",
  example: { ...example, sessionId: EXAMPLE, mediaId: EXAMPLE },
  input: ofWorkshop.extend({
    sessionId: id,
    mediaId: id.nullable(),
    sectionId: id.optional(),
  }),
  look: async (context, { workshopId, sessionId, mediaId, sectionId }) => {
    const old = await workshopNow(context, workshopId);
    const held = old.sessions.find((one) => one.id === sessionId);
    if (!held)
      throw refuse("NOT_FOUND", "This workshop has no such class.", 404);
    const { actor, services } = context;
    // Without a course only the person's own files count.
    const nameOf = async (media: string | null) =>
      media &&
      ((await services.fileName(old.courseId ?? workshopId, media, actor.id)) ??
        null);
    const file = await nameOf(mediaId);
    if (mediaId && !file)
      throw refuse("NOT_FOUND", "There is no such file of this person.", 404);
    return {
      says: `${mediaId ? "Set" : "Take off"} the recording of a class of "${old.title}"`,
      before: {
        updatedAt: old.updatedAt,
        class: held.startsAt,
        mediaId: held.recordingMediaId,
        recording: held.recordingMediaId ? "set" : null,
      },
      after: {
        // Under another name than above, or the page would leave it out.
        classOn: held.startsAt,
        recording: file,
        ...(sectionId ? { sectionId } : {}),
      },
      warning: mediaId
        ? `Learners who may watch it are told once it is ready.${old.courseId ? " It also becomes a lesson of the course." : ""}`
        : "A lesson made of it stays in the course.",
    };
  },
  calls: ({ workshopId, sessionId, ...body }) => [
    {
      method: "PUT",
      path: pathTo(workshopId, `/sessions/${sessionId}/recording`),
      body,
    },
  ],
});

const ofRegistrant = ofWorkshop.extend({ learner: learnerCodeSchema });
const named = ({ name, username }: Learner) => `${name} (@${username})`;

const registrantAdd = defineAction({
  ...proven,
  action: "registrant_add",
  does: "Give a learner a seat in a workshop without a payment.",
  example: { ...example, learner: CODE },
  input: ofRegistrant,
  look: async (context, { workshopId, learner: code }) => {
    const [old, learner, people] = await Promise.all([
      workshopNow(context, workshopId),
      context.services.learner(context.actor.id, code),
      registrantsOf(context, workshopId),
    ]);
    if (people.some((one) => one.userId === learner.id))
      throw refuse("ALREADY_REGISTERED", "This learner has a seat already.");
    if (!learner.email)
      throw refuse(
        "NO_EMAIL",
        "This learner has no email, and a seat is given by email.",
      );
    const seat = (whom: string) =>
      `Give ${whom} a seat in the workshop "${old.title}" without a payment`;
    return {
      says: seat(code),
      page: seat(named(learner)),
      subject: learner.email,
      before: { ...stateOf(old), priceMinor: old.priceMinor, seat: null },
      after: { seat: "added by staff" },
      warning: "They are told by email and in ProCodrr.",
    };
  },
  calls: ({ workshopId }, { subject }) => [
    {
      method: "POST",
      path: pathTo(workshopId, "/registrants"),
      body: { email: subject },
    },
  ],
});

const registrantRemove = defineAction({
  ...proven,
  removes: true,
  action: "registrant_remove",
  does: "Take a learner's seat in a workshop away. No money goes back: that is a refund.",
  example: { ...example, learner: CODE },
  input: ofRegistrant,
  look: async (context, { workshopId, learner: code }) => {
    const [old, learner, people] = await Promise.all([
      workshopNow(context, workshopId),
      context.services.learner(context.actor.id, code),
      registrantsOf(context, workshopId),
    ]);
    const seat = people.find((one) => one.userId === learner.id);
    if (!seat)
      throw refuse("NOT_REGISTERED", "This learner is not in this workshop.");
    const out = (whom: string) =>
      `Take ${whom} out of the workshop "${old.title}"`;
    return {
      says: out(code),
      page: out(named(learner)),
      subject: learner.id,
      before: { seat: seat.source, orderId: seat.orderId },
      after: { seat: null },
      warning:
        seat.source === "order"
          ? "They paid for it, and no money goes back by this. A refund is asked for on its own."
          : "They are not told.",
    };
  },
  calls: ({ workshopId }, { subject }) => [
    {
      method: "DELETE",
      path: pathTo(workshopId, `/registrants/${subject}`),
    },
  ],
});

/* ----------------------------------------------------------- meetings */

const ofMeeting = z.strictObject({ meetingId: id });
const meetingExample = { meetingId: EXAMPLE };
const staffIds = z.array(id).min(1).max(100);
const notify = createMeetingRequestSchema.shape.notify.unwrap().optional();

async function staffOnly({ services }: LookContext, ids: readonly string[]) {
  if ((await services.learnersAmong(ids)).size > 0)
    throw refuse(
      "NOT_STAFF",
      "One of these people is not staff. meeting_invite_learners invites learners, by code.",
    );
}
const meetingNow = async ({ api }: LookContext, meetingId: string) =>
  (await api.get(`/meetings/${meetingId}`)) as Meeting;

const meetingAdd = defineAction({
  ...common,
  mode: "change",
  action: "meeting_add",
  does: "Plan a meeting in our own room, or start one now without startsAt, and invite staff. They are told.",
  example: { title: "Planning", timeZone: "Asia/Kolkata" },
  input: z.strictObject({
    title: createMeetingRequestSchema.shape.title,
    startsAt: createMeetingRequestSchema.shape.startsAt,
    durationMinutes: updateMeetingRequestSchema.shape.durationMinutes,
    timeZone: createMeetingRequestSchema.shape.timeZone,
    linkAccess: updateMeetingRequestSchema.shape.linkAccess,
    staffIds: staffIds.optional(),
    notify,
  }),
  look: async (context, input) => {
    await staffOnly(context, input.staffIds ?? []);
    const starts = input.startsAt ? Date.parse(input.startsAt) : Date.now();
    const same = input.title
      ? await titled(context, "meetings", input.title)
      : [];
    if (
      same.some(
        ({ nextSessionAt }) =>
          nextSessionAt &&
          Math.abs(Date.parse(nextSessionAt) - starts) < 10 * 60_000,
      )
    )
      throw refuse(
        "ALREADY_THERE",
        "There is a meeting with this title at this time.",
      );
    return { says: "Plan a meeting" };
  },
  calls: ({ staffIds: inviteeUserIds, ...body }) => [
    { method: "POST", path: "/meetings", body: { ...body, inviteeUserIds } },
  ],
  answer: ([made]) => {
    const { workshop, sessionId } = made as Meeting;
    return { done: true as const, meetingId: workshop.id, sessionId };
  },
  output: z.object({ done: z.literal(true), meetingId: id, sessionId: id }),
});

const meetingInviteStaff = defineAction({
  ...common,
  mode: "change",
  action: "meeting_invite_staff",
  does: "Invite staff to a meeting. They are told.",
  example: { ...meetingExample, staffIds: [EXAMPLE] },
  input: ofMeeting.extend({ staffIds, notify }),
  look: async (context, input) => {
    await staffOnly(context, input.staffIds);
    return { says: "Invite staff to a meeting" };
  },
  calls: ({ meetingId, staffIds: userIds, notify: how }) => [
    {
      method: "POST",
      path: `/meetings/${meetingId}/invite`,
      body: { userIds, notify: how },
    },
  ],
  // The route answers with everyone invited, learners by name.
  answer: () => ({ done: true as const }),
});

const meetingInviteLearners = defineAction({
  ...asked,
  action: "meeting_invite_learners",
  does: "Invite learners to a meeting, by code. They are told.",
  example: { ...meetingExample, learners: [CODE] },
  input: ofMeeting.extend({
    learners: z.array(learnerCodeSchema).min(1).max(20),
    notify,
  }),
  look: async (context, { meetingId, learners: codes, notify: how }) => {
    const { workshop } = await meetingNow(context, meetingId);
    const learners = await Promise.all(
      codes.map((code) => context.services.learner(context.actor.id, code)),
    );
    const inviting = (whom: readonly string[]) =>
      `Invite ${whom.join(", ")} to the meeting "${workshop.title}"`;
    return {
      says: inviting(codes),
      page: inviting(learners.map(named)),
      before: { ids: learners.map((one) => one.id), when: whenOf(workshop) },
      after: {
        invited: learners.length,
        starts: workshop.sessions[0]?.startsAt ?? null,
      },
      warning:
        how === "app"
          ? "They are told in ProCodrr."
          : how === "email"
            ? "They are told by email."
            : "They are told by email with a calendar invitation.",
    };
  },
  calls: ({ meetingId, notify: how }, { before }) => [
    {
      method: "POST",
      path: `/meetings/${meetingId}/invite`,
      body: { userIds: before!.ids, notify: how },
    },
  ],
});

const meetingEdit = defineAction({
  ...asked,
  action: "meeting_edit",
  does: "Change a meeting's title, time, length or who may open its link.",
  example: { ...meetingExample, durationMinutes: 30 },
  input: ofMeeting
    .extend(updateMeetingRequestSchema.shape)
    .refine(
      (input) => Object.values(input).filter((v) => v !== undefined).length > 1,
      "Say what to change.",
    ),
  look: async (context, { meetingId, ...fields }) => {
    const { workshop, invitees } = await meetingNow(context, meetingId);
    const [held] = workshop.sessions;
    const { startsAt, durationMinutes } = fields;
    const start = held ? Date.parse(held.startsAt) : 0;
    const length = held ? Date.parse(held.endsAt) - start : 0;
    const moved =
      (startsAt !== undefined && Date.parse(startsAt) !== start) ||
      (durationMinutes !== undefined && durationMinutes * 60_000 !== length);
    return {
      says: `Change the meeting "${workshop.title}"`,
      before: {
        updatedAt: workshop.updatedAt,
        title: workshop.title,
        startsAt: held?.startsAt,
        endsAt: held?.endsAt,
        linkAccess: workshop.linkAccess,
      },
      after: fields,
      warning: `${invitees.length} people are invited. ${moved ? "They are told of the new time, also by email." : "They are not told of the change."}`,
    };
  },
  calls: ({ meetingId, ...body }) => [
    { method: "PATCH", path: `/meetings/${meetingId}`, body },
  ],
});

const ofClass = ofWorkshop.extend({ sessionId: id });
const classExample = { ...example, sessionId: EXAMPLE };
async function classNow(
  context: LookContext,
  { workshopId, sessionId }: z.infer<typeof ofClass>,
) {
  const workshop = await anyNow(context, workshopId);
  const held = workshop.sessions.find((one) => one.id === sessionId);
  if (!held) throw refuse("NOT_FOUND", "There is no such class.", 404);
  if (held.delivery !== "live")
    throw refuse("NOT_IN_OUR_ROOM", "This class is held behind its own link.");
  return { workshop, held };
}

const liveStart = defineAction({
  ...asked,
  action: "live_start",
  does: "Open the room of a class now: learners can come in.",
  example: classExample,
  input: ofClass,
  look: async (context, input) => {
    const { workshop, held } = await classNow(context, input);
    if (held.liveState === "live")
      throw refuse("ALREADY_LIVE", "This class is running already.");
    return {
      says: `Start the class "${workshop.title}" now`,
      before: { room: held.liveState, planned: held.startsAt },
      after: { room: "live" },
    };
  },
  calls: ({ workshopId, sessionId }) => [
    {
      method: "POST",
      path: `/workshops/${workshopId}/sessions/${sessionId}/live/start`,
    },
  ],
});

const liveEnd = defineAction({
  ...asked,
  action: "live_end",
  does: "End a running class for everyone in it.",
  example: classExample,
  input: ofClass,
  look: async (context, input) => {
    const { workshop, held } = await classNow(context, input);
    if (held.liveState !== "live")
      throw refuse("NOT_LIVE", "This class is not running.");
    return {
      says: `End the class "${workshop.title}" for everyone`,
      before: { room: "live" },
      after: { room: "ended" },
    };
  },
  calls: ({ workshopId, sessionId }) => [
    {
      method: "POST",
      path: `/workshops/${workshopId}/sessions/${sessionId}/live/end`,
    },
  ],
});

export const WORKSHOP_ACTIONS = [
  workshopAdd,
  workshopEdit,
  workshopPrice,
  workshopPublish,
  workshopUnpublish,
  workshopEmail,
  workshopCancel,
  workshopDelete,
  workshopRecording,
  registrantAdd,
  registrantRemove,
  meetingAdd,
  meetingInviteStaff,
  meetingInviteLearners,
  meetingEdit,
  liveStart,
  liveEnd,
];
