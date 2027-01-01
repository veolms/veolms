import {
  WORKSHOP_DEFAULT_CURRENCY,
  WORKSHOP_MAX_PRICE_MINOR,
  WORKSHOP_MAX_SEATS,
  WORKSHOP_MIN_PRICE_MINOR,
  type CreateWorkshopRequest,
  type UpdateWorkshopRequest,
  type WorkshopAdmin,
  type WorkshopResource,
  type WorkshopSessionInput,
} from "@veolms/contracts";

import type { CoverValue } from "./coverUpload";
import {
  newSessionDraft,
  sessionDraftFromAdmin,
  sessionDraftInstants,
  type SessionDraft,
} from "./workshopSessionDrafts";
import {
  rebaseSessions,
  sameSessions,
  type WaitingParts,
} from "./workshopWaitingChange";

export interface ResourceDraft extends WorkshopResource {
  key: string;
}

/** What the form of a workshop holds, new or open. */
export interface WorkshopValues extends WaitingParts, CoverValue {
  title: string;
  summary: string;
  description: string;
  hostUserId: string;
  /** Only this course's learners; empty is everyone. */
  courseId: string;
  resources: ResourceDraft[];
}

/** What keeps it from being saved, and the field it stands beside. */
export interface WorkshopProblem {
  field: "title" | "price" | "seats" | "links" | `day-${string}`;
  message: string;
}

export function emptyWorkshop(timeZone: string): WorkshopValues {
  return {
    title: "",
    summary: "",
    description: "",
    coverMediaId: null,
    coverUrl: null,
    hostUserId: "",
    courseId: "",
    isPaid: false,
    priceRupees: "",
    hasCapacity: false,
    capacity: "",
    resources: [],
    sessions: [newSessionDraft(timeZone)],
  };
}

/** The key of a link that is saved already begins with it. */
const SAVED_LINK = "saved-";

export function valuesOf(workshop: WorkshopAdmin): WorkshopValues {
  const paid = Boolean(workshop.priceMinor);
  return {
    title: workshop.title,
    summary: workshop.summary ?? "",
    description: workshop.description ?? "",
    coverMediaId: workshop.coverMediaId,
    coverUrl: workshop.coverUrl,
    hostUserId: workshop.host.userId,
    courseId: workshop.courseId ?? "",
    isPaid: paid,
    priceRupees: paid ? String(workshop.priceMinor! / 100) : "",
    hasCapacity: workshop.capacity !== null,
    capacity: workshop.capacity !== null ? String(workshop.capacity) : "",
    // Keys that do not change between loads: a new read is no edit.
    resources: workshop.resources.map((resource, index) => ({
      key: `${SAVED_LINK}${index}`,
      ...resource,
    })),
    sessions: workshop.sessions.map(sessionDraftFromAdmin),
  };
}

const same = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

export function sameValues(left: WorkshopValues, right: WorkshopValues) {
  const { sessions: leftSessions, ...leftRest } = left;
  const { sessions: rightSessions, ...rightRest } = right;
  return same(leftRest, rightRest) && sameSessions(leftSessions, rightSessions);
}

/** These go together: one without the other would mean something else. */
const GROUPS: readonly (readonly (keyof WorkshopValues)[])[] = [
  ["title"],
  ["summary"],
  ["description"],
  ["coverMediaId", "coverUrl"],
  ["hostUserId"],
  ["courseId"],
  ["isPaid", "priceRupees"],
  ["hasCapacity", "capacity"],
  ["resources"],
];

/**
 * What was typed, on top of what someone else saved since: only what was
 * changed here differs from it.
 */
export function rebaseValues(
  before: WorkshopValues,
  mine: WorkshopValues,
  server: WorkshopValues,
): WorkshopValues {
  const next = {
    ...server,
    sessions: rebaseSessions(before.sessions, mine.sessions, server.sessions),
  };
  for (const group of GROUPS)
    if (group.some((key) => !same(before[key], mine[key])))
      Object.assign(
        next,
        Object.fromEntries(group.map((key) => [key, mine[key]])),
      );
  return next;
}

function sessionInputs(
  sessions: readonly SessionDraft[],
): WorkshopSessionInput[] | WorkshopProblem {
  const inputs: WorkshopSessionInput[] = [];
  for (const session of sessions) {
    const field = `day-${session.key}` as const;
    const instants = sessionDraftInstants(session);
    if (!instants) return { field, message: "Pick a day and time" };
    const joinUrl = session.joinUrl.trim();
    const own = session.delivery === "live";
    if (!own && joinUrl && !/^https?:\/\//i.test(joinUrl))
      return { field, message: "The meeting link must start with https://" };
    inputs.push({
      ...(session.id ? { id: session.id } : {}),
      title: session.title.trim() || null,
      startsAt: instants.startsAt.toISOString(),
      endsAt: instants.endsAt.toISOString(),
      timeZone: session.timeZone,
      joinUrl: own ? null : joinUrl || null,
      passcode: own ? null : session.passcode.trim() || null,
      delivery: session.delivery,
      liveSeatCap:
        own && session.liveSeatCap ? Number(session.liveSeatCap) : null,
      liveStreamMode: session.liveStreamMode,
      liveRecord: session.liveRecord === "yes",
    });
  }
  return inputs;
}

const inRupees = (minor: number) => `₹${(minor / 100).toLocaleString("en-IN")}`;

function priceProblem(rupees: number, priceMinor: number): string | null {
  if (!(Number.isFinite(rupees) && rupees > 0)) return "Add a price";
  if (rupees * 100 < WORKSHOP_MIN_PRICE_MINOR)
    return `The lowest price is ${inRupees(WORKSHOP_MIN_PRICE_MINOR)}`;
  if (rupees * 100 > WORKSHOP_MAX_PRICE_MINOR)
    return `The highest price is ${inRupees(WORKSHOP_MAX_PRICE_MINOR)}`;
  if (priceMinor / 100 !== rupees) return "No more than two decimals";
  return null;
}

/**
 * The request for what is filled in, or what is missing. `saved` is what an
 * open workshop has: its price, left as it is, may be from before the limits.
 */
export function workshopRequest(
  values: WorkshopValues,
  saved: WorkshopValues | null = null,
): CreateWorkshopRequest | WorkshopProblem {
  const title = values.title.trim();
  if (title.length < 3)
    return {
      field: "title",
      message: title ? "At least 3 letters" : "Write a title first",
    };
  const sessions = sessionInputs(values.sessions);
  if (!Array.isArray(sessions)) return sessions;
  // A course's own learners do not pay again, and seats are only sold.
  const sold = values.isPaid && !values.courseId;
  const rupees = Number(values.priceRupees);
  const priceMinor = Math.round(rupees * 100);
  const savedPrice =
    saved?.isPaid &&
    !saved.courseId &&
    saved.priceRupees === values.priceRupees;
  if (sold && !savedPrice) {
    const problem = priceProblem(rupees, priceMinor);
    if (problem) return { field: "price", message: problem };
  }
  const limited = sold && values.capacity.trim() !== "";
  const seats = Number(values.capacity);
  if (limited && !(Number.isInteger(seats) && seats > 0))
    return { field: "seats", message: "1 or more" };
  if (limited && seats > WORKSHOP_MAX_SEATS)
    return {
      field: "seats",
      message: `Up to ${WORKSHOP_MAX_SEATS.toLocaleString("en-IN")} seats`,
    };
  if (
    values.resources.some(
      ({ key, title: name, url }) =>
        key.startsWith(SAVED_LINK) && !(name.trim() && url.trim()),
    )
  )
    return {
      field: "links",
      message: "A link needs a name and an address. Its x removes it.",
    };
  const resources = values.resources
    .map(({ title: name, url }) => ({ title: name.trim(), url: url.trim() }))
    // A new one with an empty box is left out.
    .filter((resource) => resource.title && resource.url);
  if (resources.some(({ url }) => !/^https?:\/\//i.test(url)))
    return {
      field: "links",
      message: "The address of a link must start with https://",
    };
  return {
    title,
    summary: values.summary.trim() || null,
    description: values.description.trim() || null,
    coverMediaId: values.coverMediaId,
    coverUrl: values.coverUrl,
    ...(values.hostUserId ? { hostUserId: values.hostUserId } : {}),
    courseId: values.courseId || null,
    priceMinor: sold ? priceMinor : null,
    currency: WORKSHOP_DEFAULT_CURRENCY,
    capacity: limited ? seats : null,
    resources,
    sessions,
  };
}

/**
 * Only what was changed here goes out: a price or a day someone else set
 * meanwhile stays.
 */
export function changedRequest(
  base: WorkshopValues,
  request: CreateWorkshopRequest,
): UpdateWorkshopRequest {
  const before = workshopRequest(base, base);
  if ("field" in before) {
    // What was saved cannot be compared, but a price left as it is still stays
    // out: one from before the limits is refused.
    const { priceMinor, currency, ...rest } = request;
    const saved =
      base.isPaid && !base.courseId
        ? Math.round(Number(base.priceRupees) * 100)
        : null;
    return priceMinor === saved ? rest : { ...rest, priceMinor, currency };
  }
  const changed = Object.fromEntries(
    Object.entries(request).filter(
      ([key, value]) =>
        !same(value, before[key as keyof CreateWorkshopRequest]),
    ),
  ) as UpdateWorkshopRequest;
  // A price is only right in its currency.
  return "priceMinor" in changed
    ? { ...changed, currency: request.currency }
    : changed;
}
