/** What an AI app may read about quizzes, labs, AI runs and certificates. */
import {
  aiAvailabilitySchema,
  codingExerciseSchema,
  codingExerciseVersionSchema,
  courseCodingExercisesResponseSchema,
  courseQuizAssignmentsResponseSchema,
  questionGenerationEstimateSchema,
  questionGenerationJobSchema,
  quizCoursePricingSchema,
  quizSchema,
  quizSummarySchema,
  startQuestionGenerationRequestSchema,
  type CertificateAcademySettings,
  type CertificateDesignsResponse,
  type CodingExercise,
  type CourseCertificatesResponse,
  type Permission,
} from "@veolms/contracts";
import { z } from "zod";
import type { AppReader } from "../actions/act-as.ts";
import { defineTool } from "./registry.ts";
import type { ToolServices } from "./tool-services.ts";

const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const id = z.uuid();
const ofCourse = z.strictObject({ courseId: id });
const inCourse = { courseId: EXAMPLE };
const nothing = z.strictObject({});

/** One read of our own routes, as the person: they check who may. */
function defineRead<In, Out>(spec: {
  action: string;
  does: string;
  example: In;
  input: z.ZodType<In>;
  output: z.ZodType<Out>;
  permission: Permission;
  platformWide?: boolean;
  read: (api: AppReader, input: In) => Promise<unknown>;
}) {
  return defineTool({
    name: `teaching_${spec.action}`,
    kind: "read",
    door: "teaching_read",
    action: spec.action,
    help: { does: spec.does, example: spec.example },
    // Staff wrote it, but a quiz or a lab is still text to read, not orders.
    untrusted: true,
    ownership: { by: "job", where: "our own route checks the person" },
    input: spec.input,
    output: spec.output,
    permission: spec.permission,
    platformWide: spec.platformWide,
    courseOf: (input: In) => (input as { courseId?: string }).courseId ?? null,
    run: async (services: ToolServices, actor, input: In) =>
      spec.output.parse(await spec.read(services.readAs(actor), input)),
  });
}

/** Tests and settings hold values of any shape, and the entry has a "name",
 * which no answer may have: given as JSON text. */
const labVersion = codingExerciseVersionSchema
  .omit({ tests: true, settings: true, entry: true })
  .extend({
    testsJson: z.string(),
    settingsJson: z.string(),
    entryJson: z.string(),
  })
  .strip();
const labOutput = codingExerciseSchema.extend({ editable: labVersion }).strip();

const certificatesOutput = z.object({
  thresholdPercent: z.number(),
  thresholdSource: z.enum(["course", "academy"]),
  courseNote: z.string().nullable(),
  issuedCount: z.number(),
  /** Without the certificate's own code: its public page prints a name. */
  items: z.array(
    z.object({
      certificateId: id,
      learnerId: id.nullable(),
      status: z.enum(["active", "revoked"]),
      issuedOn: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

export const TEACHING_READS = [
  defineRead({
    action: "my_quizzes",
    does: "The quizzes this person may edit, with ids.",
    example: {},
    input: nothing,
    output: z.object({ quizzes: z.array(quizSummarySchema) }),
    permission: "quiz.read",
    read: async (api) => ({ quizzes: await api.get("/quizzes/mine") }),
  }),
  defineRead({
    action: "open_quiz",
    does: "One quiz: its versions, the questions being edited, and the lessons that have it.",
    example: { quizId: EXAMPLE },
    input: z.strictObject({ quizId: id }),
    output: quizSchema,
    permission: "quiz.read",
    read: (api, { quizId }) => api.get(`/quizzes/${quizId}`),
  }),
  defineRead({
    action: "quiz_placements",
    does: "The quizzes on a course's lessons, with their rules.",
    example: inCourse,
    input: ofCourse,
    output: z.object({ placements: courseQuizAssignmentsResponseSchema }),
    permission: "quiz.read",
    read: async (api, { courseId }) => ({
      placements: await api.get(`/courses/${courseId}/quiz-assignments`),
    }),
  }),
  defineRead({
    action: "quiz_pass_price",
    does: "What a course's quizzes cost a learner who does not have the course.",
    example: inCourse,
    input: ofCourse,
    output: quizCoursePricingSchema,
    permission: "quiz.settings.update",
    read: (api, { courseId }) => api.get(`/courses/${courseId}/quiz-pricing`),
  }),
  defineRead({
    action: "labs",
    does: "A course's coding labs, with ids.",
    example: inCourse,
    input: ofCourse,
    output: courseCodingExercisesResponseSchema,
    permission: "coding.read",
    read: (api, { courseId }) =>
      api.get(`/courses/${courseId}/coding-exercises`),
  }),
  defineRead({
    action: "open_lab",
    does: "One lab as its author edits it: statement, files, answer, tests, hints.",
    example: { labId: EXAMPLE },
    input: z.strictObject({ labId: id }),
    output: labOutput,
    permission: "coding.read",
    read: async (api, { labId }) => {
      const lab = (await api.get(
        `/coding-exercises/${labId}`,
      )) as CodingExercise;
      return {
        ...lab,
        editable: {
          ...lab.editable,
          testsJson: JSON.stringify(lab.editable.tests),
          settingsJson: JSON.stringify(lab.editable.settings),
          entryJson: JSON.stringify(lab.editable.entry),
        },
      };
    },
  }),
  defineRead({
    action: "ai_available",
    does: "Whether the academy's own AI may be used now, and which models.",
    example: {},
    input: nothing,
    output: aiAvailabilitySchema,
    permission: "coding.manage",
    read: (api) => api.get("/ai/availability"),
  }),
  defineRead({
    action: "ai_run_latest",
    does: "A course's last AI run: how far it is, what it made and what it cost.",
    example: inCourse,
    input: ofCourse,
    output: z.object({ job: questionGenerationJobSchema.nullable() }),
    permission: "quiz.create",
    read: (api, { courseId }) =>
      api.get(`/courses/${courseId}/question-jobs/latest`),
  }),
  defineRead({
    action: "certificates",
    does: "A course's certificates: how many, and which learner codes have one.",
    example: inCourse as { courseId: string; cursor?: string },
    input: z.strictObject({
      courseId: id,
      cursor: z.string().max(200).optional(),
    }),
    output: certificatesOutput,
    permission: "certificate.issue",
    read: async (api, { courseId, cursor }) => {
      const page = (await api.get(
        `/certificates/admin/courses/${courseId}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      )) as CourseCertificatesResponse;
      return {
        ...page,
        items: page.items.map((item) => ({
          ...item,
          certificateId: item.id,
          learnerId: item.learner?.id ?? null,
        })),
      };
    },
  }),
  defineRead({
    action: "certificate_settings",
    does: "When the academy's courses give a certificate, and which pictures are on it.",
    example: {},
    input: nothing,
    output: z.object({
      thresholdPercent: z.number(),
      autoIssue: z.boolean(),
      hasSignature: z.boolean(),
      hasBadge: z.boolean(),
      hasBackground: z.boolean(),
    }),
    permission: "platform.settings.update",
    platformWide: true,
    read: async (api) => {
      const now = (await api.get(
        "/certificates/settings",
      )) as CertificateAcademySettings;
      return {
        ...now,
        hasSignature: now.signature !== null,
        hasBadge: now.badge !== null,
        hasBackground: now.background !== null,
      };
    },
  }),
  defineRead({
    action: "certificate_designs",
    does: "The certificate designs, and which one is in use.",
    example: {},
    input: nothing,
    output: z.object({
      designs: z.array(
        z.object({
          designId: z.string(),
          title: z.string(),
          kind: z.string(),
          isActive: z.boolean(),
        }),
      ),
    }),
    permission: "platform.settings.update",
    platformWide: true,
    read: async (api) => ({
      designs: (
        (await api.get("/certificates/designs")) as CertificateDesignsResponse
      ).items.map((one) => ({ ...one, designId: one.id, title: one.name })),
    }),
  }),
  defineTool({
    name: "teaching_ai_run_estimate",
    kind: "read",
    door: "teaching_read",
    action: "ai_run_estimate",
    help: {
      does: "What an AI run for a whole course would write and cost. Starts nothing.",
      example: {
        ...startQuestionGenerationRequestSchema.parse({ coding: false }),
        courseId: EXAMPLE,
      },
    },
    // It names lessons.
    untrusted: true,
    ownership: { by: "registry" },
    input: startQuestionGenerationRequestSchema.extend({ courseId: id }),
    output: questionGenerationEstimateSchema,
    permission: "quiz.create",
    courseOf: (input) => input.courseId,
    run: async (services: ToolServices, actor, { courseId, ...settings }) =>
      await services.runEstimate(actor, courseId, settings),
  }),
];
