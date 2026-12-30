/**
 * What an AI app may ask for about a learner. It names the learner by code;
 * the real name is on our own page only. Access, helper accounts and
 * certificates ask again for proof of the person.
 */
import {
  addAccessPeriod,
  extendCourseAccessRequestSchema,
  extensionBase,
  formatStorageBytes,
  setStorageLimitRequestSchema,
  updateStorageSettingsRequestSchema,
  type CertificateCandidatesResponse,
  type CourseCertificatesResponse,
  type StorageLearnerDetailResponse,
  type StorageSettings,
  type TaAccountOfMainResponse,
  type TaAccountResponse,
} from "@veolms/contracts";
import { z } from "zod";
import { config } from "../../../config.ts";
import { AppError } from "../../../lib/errors.ts";
import { learnerCodeSchema, readStudent } from "../tools/learner-codes.ts";
import type { Learner } from "../tools/learner-codes.repository.ts";
import { defineAction, type LookContext } from "./action.ts";
import { EXAMPLE, id, readCourse } from "./course-looks.ts";

const door = "learners_change";
const CODE = "L-K7QF2M";
const ofLearner = { learner: learnerCodeSchema };
const inCourse = z.strictObject({ ...ofLearner, courseId: id });
const example = { learner: CODE, courseId: EXAMPLE };
const note = z.string().trim().max(500).optional();

const refuse = (code: string, message: string) =>
  new AppError(409, code, message);

const who = ({ services, actor }: LookContext, code: string) =>
  services.learner(actor.id, code);
/** How our own page names them; an app only gets the code. */
const named = ({ name, username }: Learner) => `${name} (@${username})`;
/** The same sentence twice: with the code, and with the name for our page. */
const say = (
  learner: Learner,
  code: string,
  text: (whom: string) => string,
) => ({
  says: text(code),
  page: text(named(learner)),
  subject: learner.id,
});

const access = {
  door,
  permission: "student.access.manage",
  mode: "confirm",
  proof: true,
} as const;

/** The learner, the course, and the access they have to it now. */
async function accessNow(
  context: LookContext,
  { learner: code, courseId }: z.infer<typeof inCourse>,
) {
  const learner = await who(context, code);
  const [{ course }, detail] = await Promise.all([
    readCourse(context, courseId),
    readStudent(context.api, learner.username),
  ]);
  const held = detail.courses.find((one) => one.courseId === courseId);
  return {
    learner,
    course,
    held,
    before: {
      access: held?.accessStatus ?? "none",
      until: held ? (held.accessExpiresAt ?? "no end") : null,
      orderId: held?.orderId ?? null,
    },
  };
}
const pathTo = (userId: string, courseId: string) =>
  `/access/users/${userId}/courses/${courseId}`;
const LINKED = "Courses that came with this one follow it.";

const grantAccess = defineAction({
  ...access,
  action: "grant_access",
  does: "Give a learner a published course without a payment, for good or until a date.",
  example: { ...example, validUntil: "2027-12-31T23:59:59.000Z" },
  input: inCourse.extend({ validUntil: z.iso.datetime().optional() }),
  look: async (context, input) => {
    const { learner, course, held, before } = await accessNow(context, input);
    if (held?.accessStatus === "active")
      throw refuse(
        "ALREADY_HAS_ACCESS",
        "This learner has this course already. To make it longer use extend_access.",
      );
    if (course.status !== "published")
      throw refuse(
        "COURSE_NOT_GRANTABLE",
        "Only a published course can be given to a learner.",
      );
    if (input.validUntil && new Date(input.validUntil) <= new Date())
      throw refuse("DATE_PASSED", "The end date must be in the future.");
    return {
      ...say(
        learner,
        input.learner,
        (whom) => `Give ${whom} the course "${course.title}" without a payment`,
      ),
      before,
      after: { access: "active", until: input.validUntil ?? "no end" },
      warning: LINKED,
    };
  },
  calls: ({ courseId, validUntil }, { subject }) => [
    {
      method: "POST",
      path: "/access/grants",
      body: { userId: subject, courseId, validUntil: validUntil ?? null },
    },
  ],
});

const revokeAccess = defineAction({
  ...access,
  action: "revoke_access",
  does: "Take a learner's access to a course away. No money goes back.",
  example,
  input: inCourse,
  removes: true,
  look: async (context, input) => {
    const { learner, course, held, before } = await accessNow(context, input);
    if (held?.accessStatus !== "active")
      throw refuse(
        "NO_ACCESS",
        "This learner has no access to this course now.",
      );
    return {
      ...say(
        learner,
        input.learner,
        (whom) => `Take the course "${course.title}" away from ${whom}`,
      ),
      before,
      after: { access: "revoked" },
      warning: `No money goes back: that is a refund. Progress is kept, and restore_access gives the course back. ${LINKED}`,
    };
  },
  calls: ({ courseId }, { subject }) => [
    { method: "DELETE", path: pathTo(subject!, courseId) },
  ],
});

const restoreAccess = defineAction({
  ...access,
  action: "restore_access",
  does: "Give access back that staff took away, as it was.",
  example,
  input: inCourse,
  look: async (context, input) => {
    const { learner, course, held, before } = await accessNow(context, input);
    if (held?.accessStatus !== "revoked")
      throw refuse("NOT_REVOKED", "This access was not taken away.");
    const until = held.accessExpiresAt;
    if (until && new Date(until) <= new Date())
      throw refuse(
        "ENDED",
        "This access would have ended by now. Use grant_access.",
      );
    return {
      ...say(
        learner,
        input.learner,
        (whom) => `Give ${whom} the course "${course.title}" back`,
      ),
      before: { ...before, until: null },
      after: { access: "active", until: until ?? "no end" },
      // Another end than the page showed needs a new click.
      object: until ?? "no end",
      warning: LINKED,
    };
  },
  calls: ({ courseId }, { subject }) => [
    { method: "POST", path: `${pathTo(subject!, courseId)}/restore` },
  ],
});

const extendAccess = defineAction({
  ...access,
  action: "extend_access",
  does: 'Make a learner\'s access longer: { kind: "extend", amount, unit } or { kind: "lifetime" }. They get an email unless notify is false.',
  example: {
    ...example,
    extension: { kind: "extend", amount: 3, unit: "months", notify: true },
  },
  input: inCourse.extend({ extension: extendCourseAccessRequestSchema }),
  look: async (context, input) => {
    const { learner, course, held, before } = await accessNow(context, input);
    const { extension } = input;
    if (!held || !["active", "expired"].includes(held.accessStatus))
      throw refuse(
        "NOT_EXTENDABLE",
        "There is no access to make longer: use restore_access or grant_access.",
      );
    const end = held.accessExpiresAt ? new Date(held.accessExpiresAt) : null;
    if (!end) throw refuse("LIFETIME", "This access has no end already.");
    const length =
      extension.kind === "lifetime"
        ? "without an end"
        : `by ${extension.amount} ${extension.unit}`;
    return {
      ...say(
        learner,
        input.learner,
        (whom) => `Extend the access of ${whom} to "${course.title}" ${length}`,
      ),
      before,
      after: {
        access: "active",
        // To the day: counted from today when the access has ended.
        until:
          extension.kind === "lifetime"
            ? "no end"
            : addAccessPeriod(
                extensionBase(end, new Date()),
                extension.amount,
                extension.unit,
              )
                .toISOString()
                .slice(0, 10),
        emailToLearner: extension.notify,
      },
      warning: LINKED,
    };
  },
  calls: ({ courseId, extension }, { subject }) => [
    {
      method: "POST",
      path: `${pathTo(subject!, courseId)}/validity`,
      body: extension,
    },
  ],
});

const helper = {
  door,
  permission: "role.assign",
  mode: "confirm",
  proof: true,
} as const;
const HELPER_MAY =
  "A helper answers learners' questions and can open every published course.";

const makeHelper = defineAction({
  ...helper,
  action: "make_helper",
  does: "Make a learner a teaching assistant: they get a second account, with the email you give or the one we suggest, and are told in their chat.",
  example: { learner: CODE },
  input: z.strictObject({
    ...ofLearner,
    email: z.email().max(254).optional(),
  }),
  look: async (context, { learner: code, email }) => {
    const learner = await who(context, code);
    const { account, suggestedEmail } = (await context.api.get(
      `/team/ta-accounts/by-main/${learner.id}`,
    )) as TaAccountOfMainResponse;
    if (account)
      throw refuse("ALREADY_HELPER", "This learner has a helper account.");
    const address = email ?? suggestedEmail;
    if (!address)
      throw refuse("EMAIL_NEEDED", "Give an email for the account.");
    return {
      ...say(
        learner,
        code,
        (whom) => `Make ${whom} a teaching assistant with an own account`,
      ),
      before: { helperAccount: null },
      after: { helperAccount: address.toLowerCase() },
      warning: `${HELPER_MAY} The sign-in codes go to the learner's chat.`,
    };
  },
  calls: (_input, { subject, after }) => [
    {
      method: "POST",
      path: "/team/ta-accounts",
      body: { mainUserId: subject, email: after!.helperAccount },
    },
  ],
});

/** A helper account, by the code `helpers` gives for it. */
async function helperNow(context: LookContext, code: string) {
  const learner = await who(context, code);
  const { account } = (await context.api.get(
    `/team/ta-accounts/${learner.id}`,
  )) as TaAccountResponse;
  return {
    learner,
    before: {
      status: account.status,
      belongsTo: account.main?.username ?? null,
      roles: account.roles.map((role) => role.name),
    },
  };
}
const ofHelper = z.strictObject({ helper: learnerCodeSchema });

const editHelper = defineAction({
  ...helper,
  action: "edit_helper",
  does: "Pause or resume a helper account, or give it to another learner, whose chat gets the sign-in codes from then on.",
  example: { helper: CODE, status: "suspended" as const },
  input: ofHelper
    .extend({
      status: z.enum(["active", "suspended"]).optional(),
      belongsTo: learnerCodeSchema.optional(),
    })
    .refine((input) => input.status ?? input.belongsTo, {
      message: "Say what to change.",
    }),
  look: async (context, { helper: code, status, belongsTo }) => {
    const { learner, before } = await helperNow(context, code);
    const main = belongsTo ? await who(context, belongsTo) : undefined;
    return {
      ...say(learner, code, (whom) => `Change the helper account ${whom}`),
      object: main?.id,
      before,
      after: {
        ...(status ? { status } : {}),
        ...(main ? { belongsTo: main.username } : {}),
      },
      warning: "A pause or a new owner signs the account out everywhere.",
    };
  },
  calls: ({ status }, { subject, object }) => [
    {
      method: "PATCH",
      path: `/team/ta-accounts/${subject}`,
      body: {
        ...(status ? { status } : {}),
        ...(object ? { mainUserId: object } : {}),
      },
    },
  ],
});

const removeHelper = defineAction({
  ...helper,
  permission: "team.remove",
  action: "remove_helper",
  does: "Close a helper account for good. Its answers stay.",
  example: { helper: CODE },
  input: ofHelper,
  removes: true,
  look: async (context, { helper: code }) => {
    const { learner, before } = await helperNow(context, code);
    return {
      ...say(
        learner,
        code,
        (whom) => `Close the helper account ${whom} for good`,
      ),
      before,
      after: { status: "closed" },
      warning: "This cannot be undone. Its answers stay; the learner is told.",
    };
  },
  calls: (_input, { subject }) => [
    { method: "DELETE", path: `/team/ta-accounts/${subject}` },
  ],
});

const certificate = {
  door,
  platformWide: true,
  mode: "confirm",
  proof: true,
} as const;

const issueCertificate = defineAction({
  ...certificate,
  permission: "certificate.issue",
  action: "issue_certificate",
  does: "Give a learner a course's certificate by hand, whatever their progress.",
  example,
  input: inCourse,
  look: async (context, { learner: code, courseId }) => {
    const learner = await who(context, code);
    const [{ course }, { items }] = await Promise.all([
      readCourse(context, courseId),
      context.api.get(
        `/certificates/admin/courses/${courseId}/candidates?q=${encodeURIComponent(learner.email ?? learner.username)}`,
      ) as Promise<CertificateCandidatesResponse>,
    ]);
    const candidate = items.find((one) => one.userId === learner.id);
    if (!candidate)
      throw refuse("NOT_IN_COURSE", "This learner is not in this course.");
    if (candidate.hasCertificate)
      throw refuse("HAS_CERTIFICATE", "This learner has the certificate.");
    if (candidate.nameProblem)
      throw refuse(
        "NAME_CANNOT_BE_PRINTED",
        "The learner's profile name cannot be printed. They must change it first.",
      );
    return {
      ...say(
        learner,
        code,
        (whom) => `Give ${whom} the certificate of "${course.title}"`,
      ),
      before: { certificate: "none" },
      after: {
        certificate: "issued",
        printedName: candidate.name,
        finishedPercent: candidate.progressPercent,
      },
    };
  },
  calls: ({ courseId }, { subject }) => [
    {
      method: "POST",
      path: `/certificates/admin/courses/${courseId}/issue`,
      body: { userId: subject },
    },
  ],
});

const ofCertificate = z.strictObject({ courseId: id, certificateId: id });

/** A certificate of this course. The route gives pages only. */
async function certificateNow(
  context: LookContext,
  { courseId, certificateId }: z.infer<typeof ofCertificate>,
) {
  const { course } = await readCourse(context, courseId);
  let cursor: string | null = null;
  do {
    const page = (await context.api.get(
      `/certificates/admin/courses/${courseId}?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    )) as CourseCertificatesResponse;
    const found = page.items.find((one) => one.id === certificateId);
    if (found) return { course, found };
    cursor = page.nextCursor;
  } while (cursor);
  throw new AppError(
    404,
    "CERTIFICATE_NOT_FOUND",
    "This course has no certificate with that id.",
  );
}
const certificateLook = (
  { course, found }: Awaited<ReturnType<typeof certificateNow>>,
  verb: string,
) => ({
  says: `${verb} a certificate of "${course.title}"`,
  page: `${verb} the certificate of ${found.recipientName} for "${course.title}" (${found.displayCode})`,
  before: { status: found.status },
});

const revokeCertificate = defineAction({
  ...certificate,
  permission: "certificate.revoke",
  action: "revoke_certificate",
  does: "Make a certificate not valid any more, with the reason.",
  example: {
    courseId: EXAMPLE,
    certificateId: EXAMPLE,
    reason: "Issued by mistake",
  },
  input: ofCertificate.extend({ reason: z.string().trim().min(1).max(500) }),
  removes: true,
  look: async (context, { reason, ...input }) => {
    const now = await certificateNow(context, input);
    if (now.found.status !== "active")
      throw refuse("NOT_ACTIVE", "This certificate is not valid already.");
    return {
      ...certificateLook(now, "Take back"),
      after: { status: "revoked", reason },
      warning: "Whoever checks it sees that it is not valid any more.",
    };
  },
  calls: ({ certificateId, reason }) => [
    {
      method: "POST",
      path: `/certificates/admin/${certificateId}/revoke`,
      body: { reason },
    },
  ],
});

const restoreCertificate = defineAction({
  ...certificate,
  permission: "certificate.revoke",
  action: "restore_certificate",
  does: "Make a certificate that was taken back valid again.",
  example: { courseId: EXAMPLE, certificateId: EXAMPLE },
  input: ofCertificate,
  look: async (context, input) => {
    const now = await certificateNow(context, input);
    if (now.found.status !== "revoked")
      throw refuse("NOT_REVOKED", "This certificate is valid.");
    return {
      ...certificateLook(now, "Make valid again"),
      after: { status: "active" },
    };
  },
  calls: ({ certificateId }) => [
    { method: "POST", path: `/certificates/admin/${certificateId}/restore` },
  ],
});

const storage = {
  door,
  permission: "storage.manage",
  mode: "confirm",
} as const;
const limit = updateStorageSettingsRequestSchema.shape.defaultLimitBytes;
const gigabytes = 5 * 1024 ** 3;

/** A learner's space now, in words a person reads. */
async function spaceNow(context: LookContext, code: string) {
  const learner = await who(context, code);
  const { learner: now } = (await context.api.get(
    `/storage/learners/${learner.id}`,
  )) as StorageLearnerDetailResponse;
  return {
    learner,
    now,
    before: {
      limit: `${formatStorageBytes(now.limitBytes)}${now.customLimit ? "" : " (as everyone)"}`,
      uploads: now.blocked ? "blocked" : "allowed",
      ...(now.pendingRequest ? { openRequest: "waiting" } : {}),
    },
    /** The request that the page is about: a newer one is another ask. */
    object: now.pendingRequest?.id,
  };
}

const storageLimit = defineAction({
  ...storage,
  action: "storage_limit",
  does: "Set how much space a learner's files may take, in bytes; null is what everyone gets.",
  example: { learner: CODE, limitBytes: gigabytes },
  input: z.strictObject({
    ...ofLearner,
    limitBytes: setStorageLimitRequestSchema.shape.limitBytes,
  }),
  look: async (context, { learner: code, limitBytes }) => {
    const { learner, before, object } = await spaceNow(context, code);
    return {
      ...say(learner, code, (whom) => `Change the storage limit of ${whom}`),
      object,
      before,
      after: {
        limit:
          limitBytes === null ? "as everyone" : formatStorageBytes(limitBytes),
        ...(object ? { openRequest: "approved, if this is more space" } : {}),
      },
    };
  },
  calls: ({ limitBytes }, { subject }) => [
    {
      method: "PUT",
      path: `/storage/learners/${subject}/limit`,
      body: { limitBytes },
    },
  ],
});

/** The request the page shows is the one the click answers. */
function openRequest({ now }: Awaited<ReturnType<typeof spaceNow>>) {
  if (!now.pendingRequest)
    throw refuse("NO_REQUEST", "This learner is not asking for space now.");
  return now.pendingRequest.id;
}

const approveStorage = defineAction({
  ...storage,
  action: "approve_storage",
  does: "Say yes to a learner's request for space, with the new limit in bytes. They read the note.",
  example: { learner: CODE, limitBytes: gigabytes },
  input: z.strictObject({ ...ofLearner, limitBytes: limit, note }),
  look: async (context, input) => {
    const space = await spaceNow(context, input.learner);
    return {
      ...say(
        space.learner,
        input.learner,
        (whom) => `Give ${whom} the space they asked for`,
      ),
      object: openRequest(space),
      before: space.before,
      after: {
        limit: formatStorageBytes(input.limitBytes),
        note: input.note ?? null,
      },
    };
  },
  calls: ({ limitBytes, note: text }, { object }) => [
    {
      method: "POST",
      path: `/storage/requests/${object}/approve`,
      body: { limitBytes, note: text },
    },
  ],
});

const declineStorage = defineAction({
  ...storage,
  action: "decline_storage",
  does: "Say no to a learner's request for space. They read the note.",
  example: { learner: CODE, note: "Please delete old videos first." },
  input: z.strictObject({ ...ofLearner, note }),
  look: async (context, input) => {
    const space = await spaceNow(context, input.learner);
    return {
      ...say(
        space.learner,
        input.learner,
        (whom) => `Say no to ${whom}, who asks for more space`,
      ),
      object: openRequest(space),
      before: space.before,
      after: { answer: "no", note: input.note ?? null },
    };
  },
  calls: ({ note: text }, { object }) => [
    {
      method: "POST",
      path: `/storage/requests/${object}/decline`,
      body: { note: text },
    },
  ],
});

const blockUploads = defineAction({
  ...storage,
  action: "block_uploads",
  does: "Stop a learner from sending files.",
  example: { learner: CODE },
  input: z.strictObject({ ...ofLearner, reason: note }),
  removes: true,
  look: async (context, { learner: code, reason }) => {
    const { learner, now, before, object } = await spaceNow(context, code);
    if (now.blocked) throw refuse("BLOCKED", "Their uploads are blocked.");
    return {
      ...say(learner, code, (whom) => `Stop ${whom} from sending files`),
      object,
      before,
      after: {
        uploads: "blocked",
        reason: reason ?? null,
        ...(object
          ? { openRequest: "declined, the learner reads the reason" }
          : {}),
      },
    };
  },
  calls: ({ reason }, { subject }) => [
    {
      method: "POST",
      path: `/storage/learners/${subject}/block`,
      body: { reason },
    },
  ],
});

const unblockUploads = defineAction({
  ...storage,
  action: "unblock_uploads",
  does: "Let a learner send files again.",
  example: { learner: CODE },
  input: z.strictObject(ofLearner),
  look: async (context, { learner: code }) => {
    const { learner, now, before } = await spaceNow(context, code);
    if (!now.blocked)
      throw refuse("NOT_BLOCKED", "Their uploads are not blocked.");
    return {
      ...say(learner, code, (whom) => `Let ${whom} send files again`),
      before,
      after: { uploads: "allowed" },
    };
  },
  calls: (_input, { subject }) => [
    { method: "POST", path: `/storage/learners/${subject}/unblock` },
  ],
});

const storageDefault = defineAction({
  ...storage,
  action: "storage_default",
  does: "Set the space every learner gets, in bytes.",
  example: { defaultLimitBytes: gigabytes },
  input: z.strictObject({ defaultLimitBytes: limit }),
  look: async ({ api }, { defaultLimitBytes }) => {
    const now = (await api.get("/storage/settings")) as StorageSettings;
    return {
      says: `Give every learner ${formatStorageBytes(defaultLimitBytes)} for their files`,
      before: { everyone: formatStorageBytes(now.defaultLimitBytes) },
      after: { everyone: formatStorageBytes(defaultLimitBytes) },
      warning: "Learners with a limit of their own keep it.",
    };
  },
  calls: (body) => [{ method: "PUT", path: "/storage/settings", body }],
});

const storageRecount = defineAction({
  ...storage,
  mode: "change",
  action: "storage_recount",
  does: "Count a learner's files again, when the number looks wrong.",
  example: { learner: CODE },
  input: z.strictObject(ofLearner),
  look: async (context, { learner: code }) =>
    say(await who(context, code), code, (whom) => `Count the files of ${whom}`),
  calls: (_input, { subject }) => [
    { method: "POST", path: `/storage/learners/${subject}/recount` },
  ],
});

const addLearner = defineAction({
  door,
  permission: "student.create",
  mode: "change",
  action: "add_learner",
  does: "Where the person adds a new learner themselves. Never ask for a name, email or phone number in the chat.",
  example: {},
  input: z.strictObject({}),
  look: async () => ({ says: "Open the students page" }),
  calls: () => [],
  output: z.object({ openInBrowser: z.url(), then: z.string() }),
  answer: () => ({
    openInBrowser: new URL("/students", config.WEB_URL).href,
    then: "Nothing was made. The person clicks Add student there and types the details.",
  }),
});

export const LEARNERS_ACTIONS = [
  grantAccess,
  revokeAccess,
  restoreAccess,
  extendAccess,
  makeHelper,
  editHelper,
  removeHelper,
  issueCertificate,
  revokeCertificate,
  restoreCertificate,
  storageLimit,
  approveStorage,
  declineStorage,
  blockUploads,
  unblockUploads,
  storageDefault,
  storageRecount,
  addLearner,
];
