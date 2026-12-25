/** What an AI app may read about learners: codes, never who they are. */
import {
  accessGrantSourceSchema,
  accessGrantStatusSchema,
  storageBreakdownSchema,
  storageLearnerFilterSchema,
  storageRequestStatusSchema,
  storageSettingsSchema,
  storageStateSchema,
  storageSummarySchema,
  studentCourseDetailSchema,
  studentDetailResponseSchema,
  taAccountStatusSchema,
  taMainAccountStateSchema,
  type AcademyEnrollmentListResponse,
  type AccessGrant,
  type CertificateCandidatesResponse,
  type StorageLearner,
  type StorageLearnerDetailResponse,
  type StorageLearnersResponse,
  type StudentDetailResponse,
  type StudentListResponse,
  type TaAccountListResponse,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { isWhole } from "./learner-codes.repository.ts";
import { learnerCodeSchema, learnerNotFound } from "./learner-codes.ts";
import { byId, queryOf, readsBehind } from "./read-job.ts";

const defineRead = readsBehind("learners_read");

const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const id = z.uuid();
const time = z.string();
const nothing = z.strictObject({});
const one = z.strictObject({ learner: learnerCodeSchema });
const example = { learner: "L-K7QF2M" };

const progress = {
  joinedAt: time,
  enrolledCoursesCount: z.number(),
  completedCoursesCount: z.number(),
  averageProgressPercent: z.number(),
};
const openOutput = z.object({
  learnerId: id,
  joinedAt: time,
  metrics: studentDetailResponseSchema.shape.metrics,
  courses: z.array(
    studentCourseDetailSchema
      .pick({
        courseId: true,
        courseTitle: true,
        accessStatus: true,
        accessStartsAt: true,
        accessExpiresAt: true,
        orderId: true,
      })
      .extend({ enrolledAt: time, enrollmentSource: z.string() })
      .strip(),
  ),
});
const opened = (detail: StudentDetailResponse) => ({
  ...detail,
  learnerId: detail.student.id,
  joinedAt: detail.student.joinedAt,
});

/** Without the notes: learners and staff typed them. */
const request = z.object({
  requestId: id,
  status: storageRequestStatusSchema,
  usedBytes: z.number(),
  limitBytes: z.number(),
  grantedLimitBytes: z.number().nullable(),
  createdAt: time,
  decidedAt: time.nullable(),
});
const space = z.object({
  learnerId: id,
  usedBytes: z.number(),
  limitBytes: z.number(),
  customLimit: z.boolean(),
  percentUsed: z.number(),
  lastUploadAt: time.nullable(),
  blockedAt: time.nullable(),
  pendingRequest: request.nullable(),
});
const spaceOf = (learner: StorageLearner) => ({
  ...learner,
  learnerId: learner.userId,
  blockedAt: learner.blocked?.at ?? null,
  pendingRequest: learner.pendingRequest && {
    ...learner.pendingRequest,
    requestId: learner.pendingRequest.id,
  },
});

export const LEARNERS_READS = [
  defineRead({
    action: "find",
    does: "One learner's code, from their whole email, phone number or username. Parts and names find nobody.",
    example: { who: "learner@example.com" },
    input: z.strictObject({ who: z.string().trim().min(3).max(254) }),
    output: openOutput,
    permission: "student.read",
    read: async (api, { who }, { services }) => {
      for (const username of await services.usernamesLike(who)) {
        try {
          const detail = (await api.get(
            `/students/${encodeURIComponent(username)}`,
          )) as StudentDetailResponse;
          // The route leaves out what this person may not see, and what is
          // left out finds nobody.
          if (isWhole(who, detail.student)) return opened(detail);
        } catch (error) {
          if (!(error instanceof AppError && error.statusCode === 404))
            throw error;
        }
      }
      throw learnerNotFound();
    },
  }),
  defineRead({
    action: "list",
    does: "Learners this person may see, newest first, or by courses or progress; with a next page.",
    example: { status: "active" as const },
    input: z.strictObject({
      courseId: id.optional(),
      status: z.enum(["all", "active", "completed", "inactive"]).optional(),
      // Not by name: the order would say who is who.
      sortBy: z.enum(["recent", "courses", "progress"]).optional(),
      cursor: z.string().max(500).optional(),
    }),
    output: z.object({
      learners: z.array(z.object({ learnerId: id, ...progress })),
      nextCursor: z.string().nullable(),
      totalCount: z.number().optional(),
    }),
    permission: "student.read",
    read: async (api, input) => {
      const page = (await api.get(
        `/students${queryOf({ ...input, limit: 50 })}`,
      )) as StudentListResponse;
      return {
        ...page,
        learners: page.students.map((student) => ({
          ...student,
          learnerId: student.id,
        })),
      };
    },
  }),
  defineRead({
    action: "open",
    does: "One learner: their courses, how far they are, and until when they have access.",
    example,
    input: one,
    output: openOutput,
    permission: "student.read",
    read: async (api, { learner }, { services, actor }) => {
      const { username } = await services.learner(actor.id, learner);
      return opened(
        (await api.get(
          `/students/${encodeURIComponent(username)}`,
        )) as StudentDetailResponse,
      );
    },
  }),
  defineRead({
    action: "access",
    does: "Every access a learner was given: bought, free or by staff, and whether it still counts.",
    example,
    input: one,
    output: z.object({
      grants: z.array(
        z.object({
          grantId: id,
          courseId: id,
          status: accessGrantStatusSchema,
          source: accessGrantSourceSchema,
          validFrom: time,
          validUntil: time.nullish(),
        }),
      ),
    }),
    permission: "student.access.manage",
    read: async (api, { learner }, { services, actor }) => {
      const { id: userId } = await services.learner(actor.id, learner);
      const grants = (await api.get(
        `/access/users/${userId}/grants`,
      )) as AccessGrant[];
      return {
        grants: grants.map((grant) => ({ ...grant, grantId: grant.id })),
      };
    },
  }),
  defineRead({
    action: "enrollments",
    does: "The ten newest enrolments of the academy.",
    example: {},
    input: nothing,
    output: z.object({
      items: z.array(
        z.object({
          learnerId: id.nullable(),
          courseTitle: z.string(),
          averageProgressPercent: z.number().nullable(),
          enrolledAt: time,
        }),
      ),
    }),
    permission: "enrollment.read",
    platformWide: true,
    read: async (api, _input, { services }) => {
      const { items } = (await api.get(
        "/enrollments",
      )) as AcademyEnrollmentListResponse;
      const ids = await services.idsOfUsernames(
        items.map((item) => item.student.username),
      );
      return {
        items: items.map((item) => ({
          ...item,
          learnerId: ids.get(item.student.username) ?? null,
          courseTitle: item.course.title,
        })),
      };
    },
  }),
  defineRead({
    action: "storage",
    does: "How much space learners' files take, and who asks for more.",
    example: { filter: "requested" as const },
    input: z.strictObject({
      filter: storageLearnerFilterSchema.optional(),
      sort: z.enum(["used", "percent", "last_upload", "requested"]).optional(),
      page: z.number().int().min(1).max(100_000).optional(),
    }),
    output: z.object({
      learners: z.array(space),
      total: z.number(),
      page: z.number(),
      pageSize: z.number(),
      summary: storageSummarySchema,
    }),
    permission: "storage.read",
    read: async (api, input) => {
      const page = (await api.get(
        `/storage/learners${queryOf(input)}`,
      )) as StorageLearnersResponse;
      return { ...page, learners: page.learners.map(spaceOf) };
    },
  }),
  defineRead({
    action: "open_storage",
    does: "One learner's space: what takes it, and their requests for more.",
    example,
    input: one,
    output: z.object({
      learner: space,
      breakdown: storageBreakdownSchema,
      requests: z.array(request),
    }),
    permission: "storage.read",
    read: async (api, { learner }, { services, actor }) => {
      const { id: userId } = await services.learner(actor.id, learner);
      const detail = (await api.get(
        `/storage/learners/${userId}`,
      )) as StorageLearnerDetailResponse;
      return {
        ...detail,
        learner: spaceOf(detail.learner),
        requests: detail.requests.map((made) => ({
          ...made,
          requestId: made.id,
        })),
      };
    },
  }),
  defineRead({
    action: "storage_settings",
    does: "The space every learner gets, in bytes.",
    example: {},
    input: nothing,
    output: storageSettingsSchema,
    permission: "storage.read",
    read: (api) => api.get("/storage/settings"),
  }),
  defineRead({
    action: "helpers",
    does: "Learners who help as teaching assistants: whose account it is, and whether it is on.",
    example: {},
    input: nothing,
    output: z.object({
      helpers: z.array(
        z.object({
          /** The helper account itself. */
          account: z.object({ learnerId: id }),
          /** The learner it belongs to. */
          of: z.object({ learnerId: id }).nullable(),
          status: taAccountStatusSchema,
          mainState: taMainAccountStateSchema,
          hasExtraRoles: z.boolean(),
          lastSignInAt: time.nullable(),
          createdAt: time,
        }),
      ),
    }),
    permission: "team.read",
    read: async (api) => {
      const { accounts } = (await api.get(
        "/team/ta-accounts",
      )) as TaAccountListResponse;
      return {
        helpers: accounts.map((account) => ({
          ...account,
          account: { learnerId: account.userId },
          of: account.main && { learnerId: account.main.userId },
        })),
      };
    },
  }),
  defineRead({
    action: "certificate_candidates",
    does: "Learners of a course who could get its certificate by hand, at most 30: how far they are, and who has one.",
    example: { courseId: EXAMPLE },
    input: z.strictObject({ courseId: id }),
    output: z.object({
      candidates: z.array(
        z.object({
          learnerId: id,
          progressPercent: z.number(),
          hasCertificate: z.boolean(),
          nameCannotBePrinted: z.boolean(),
        }),
      ),
    }),
    permission: "certificate.issue",
    read: async (api, { courseId }) => {
      const { items } = (await api.get(
        `/certificates/admin/courses/${courseId}/candidates`,
      )) as CertificateCandidatesResponse;
      return {
        candidates: byId(items, (item) => item.userId).map((item) => ({
          ...item,
          learnerId: item.userId,
          nameCannotBePrinted: item.nameProblem !== null,
        })),
      };
    },
  }),
];
