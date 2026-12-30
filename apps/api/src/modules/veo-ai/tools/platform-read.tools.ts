/** The platform's settings for an admin's AI app: no key or part of one, no
 * learner's name or words. */
import {
  aiEffortSettingSchema,
  aiModelSchema,
  aiProviderSchema,
  chatSettingsSchema,
  homePageSettingsSchema,
  legalPageSchema,
  legalPageSlugSchema,
  staticSiteRebuildStatusSchema,
  type AcademyBrandResponse,
  type AiSettingsResponse,
  type ChatSettingsResponse,
  type HomePageDiscussionListResponse,
  type HomePageLessonVideoOptionsResponse,
  type HomePageOptionsResponse,
  type HomePageSettingsResponse,
  type LegalPagesResponse,
  type NoticesSender,
  type PlatformSettingsResponse,
  type VeoAgentInfoResponse,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { readsBehind } from "./read-job.ts";

const defineRead = readsBehind("platform_read");

const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const id = z.uuid();
const nothing = z.strictObject({});
const settings = {
  permission: "platform.settings.read",
  platformWide: true,
  example: {},
  input: nothing,
} as const;

export const PLATFORM_READS = [
  defineRead({
    ...settings,
    action: "settings",
    does: "The default look, the streak rule, the rules for learners' sign-in, and the invoice details. The invoice's email and phone are in ProCodrr only.",
    output: z.object({
      defaultDisplayMode: z.string(),
      defaultColorTheme: z.string(),
      defaultVideoPlayerTheme: z.string(),
      streakThresholdPercent: z.number(),
      requireVerifiedPhoneForEnrollment: z.boolean(),
      maxDevicesPerStudent: z.number().nullable(),
      maxSimultaneousStreams: z.number().nullable(),
      allowAiApps: z.boolean(),
      invoiceCompany: z.string(),
      invoiceAddress: z.string(),
      gstEnabled: z.boolean(),
      gstRatePercent: z.number(),
      gstin: z.string(),
      invoiceNumberPrefix: z.string(),
      signatoryLabel: z.string(),
      footerNote: z.string(),
      showLogo: z.boolean(),
    }),
    read: async (api) => {
      const { settings: now } = (await api.get(
        "/platform/settings",
      )) as PlatformSettingsResponse;
      return {
        ...now.appearance,
        ...now.learning,
        ...now.security,
        ...now.invoice,
        invoiceCompany: now.invoice.companyName,
        invoiceAddress: now.invoice.address,
        invoiceNumberPrefix: now.invoice.numberPrefix,
      };
    },
  }),
  defineRead({
    ...settings,
    action: "brand",
    does: "The academy's name and whether it has a logo.",
    output: z.object({ academyName: z.string(), hasLogo: z.boolean() }),
    read: async (api) => {
      const brand = (await api.get("/academy/brand")) as AcademyBrandResponse;
      return { academyName: brand.name, hasLogo: brand.logoUrl !== null };
    },
  }),
  defineRead({
    ...settings,
    action: "home_page",
    does: "The public home page as it is saved: its headline, video, festive offer, highlights and sections.",
    output: homePageSettingsSchema,
    read: async (api) =>
      ((await api.get("/home/page-settings")) as HomePageSettingsResponse)
        .settings,
  }),
  defineRead({
    ...settings,
    action: "home_options",
    does: "Courses and learners' comments the home page can show. A comment is an id with its length and likes; its words are in ProCodrr only.",
    output: z.object({
      courses: z.array(
        z.object({ courseId: id, title: z.string(), isFree: z.boolean() }),
      ),
      comments: z.array(
        z.object({
          threadId: id,
          kind: z.enum(["comment", "question"]),
          courseId: id,
          lessonId: id,
          length: z.number(),
          likeCount: z.number(),
          replyCount: z.number(),
        }),
      ),
    }),
    read: async (api) => {
      const options = (await api.get(
        "/home/page-settings/options",
      )) as HomePageOptionsResponse;
      return {
        courses: options.courses.map((one) => ({ ...one, courseId: one.id })),
        comments: options.discussions.map((one) => ({
          ...one,
          threadId: one.id,
          length: one.snippet.length,
        })),
      };
    },
  }),
  defineRead({
    ...settings,
    action: "home_videos",
    does: "The lessons of a course whose video can stand on the home page.",
    example: { courseId: EXAMPLE },
    input: z.strictObject({ courseId: id }),
    output: z.object({
      lessons: z.array(
        z.object({
          lessonId: id,
          number: z.number(),
          title: z.string(),
          sectionTitle: z.string(),
          isPreview: z.boolean(),
          isReady: z.boolean(),
        }),
      ),
    }),
    read: async (api, { courseId }) => {
      const { lessons } = (await api.get(
        `/home/page-settings/options/courses/${courseId}/lessons`,
      )) as HomePageLessonVideoOptionsResponse;
      return { lessons: lessons.map((one) => ({ ...one, lessonId: one.id })) };
    },
  }),
  defineRead({
    ...settings,
    action: "home_discussions",
    does: "Which learners' comments stand on the home page, in order, and which are hidden there.",
    output: z.object({
      pinnedThreadIds: z.array(id),
      hiddenThreadIds: z.array(id),
    }),
    read: async (api) =>
      (await api.get(
        "/home/page-settings/discussions",
      )) as HomePageDiscussionListResponse,
  }),
  defineRead({
    ...settings,
    permission: "platform.settings.update",
    action: "legal_pages",
    does: "The legal and contact pages that were changed; the others show their built-in text.",
    output: z.object({
      changed: z.array(
        z.object({
          slug: legalPageSlugSchema,
          title: z.string(),
          updatedAt: z.string(),
        }),
      ),
      builtIn: z.array(legalPageSlugSchema),
    }),
    read: async (api) => {
      const { pages } = (await api.get(
        "/platform/legal-pages",
      )) as LegalPagesResponse;
      return {
        changed: pages,
        builtIn: legalPageSlugSchema.options.filter(
          (slug) => !pages.some((page) => page.slug === slug),
        ),
      };
    },
  }),
  defineRead({
    ...settings,
    permission: "platform.settings.update",
    action: "legal_page",
    does: "The whole text of a changed legal page.",
    example: { slug: "terms" as const },
    input: z.strictObject({ slug: legalPageSlugSchema }),
    output: legalPageSchema,
    read: async (api, { slug }) => {
      const { pages } = (await api.get(
        "/platform/legal-pages",
      )) as LegalPagesResponse;
      const page = pages.find((one) => one.slug === slug);
      if (!page)
        throw new AppError(
          404,
          "BUILT_IN_TEXT",
          "This page was never changed: its built-in text is on the public site.",
        );
      return page;
    },
  }),
  defineRead({
    ...settings,
    permission: "platform.settings.update",
    action: "site_rebuild_status",
    does: "How the last rebuild of the public pages went.",
    output: staticSiteRebuildStatusSchema.omit({ runUrl: true }).strip(),
    read: (api) => api.get("/platform/static-pages"),
  }),
  defineRead({
    ...settings,
    action: "ai_settings",
    does: "The academy's own AI: on or off, its models with prices, the monthly budget and what was used. Keys stay in ProCodrr.",
    output: z.object({
      enabled: z.boolean(),
      model: z.string(),
      tierModels: z.object({
        economy: z.string(),
        balanced: z.string(),
        best: z.string(),
      }),
      gradingModel: z.string(),
      effort: aiEffortSettingSchema,
      monthlyBudgetUsd: z.number().nullable(),
      learnerComments: z.boolean(),
      shareSummaries: z.boolean(),
      providers: z.array(
        z.object({
          provider: aiProviderSchema,
          label: z.string(),
          connected: z.boolean(),
        }),
      ),
      models: z.array(aiModelSchema),
      usedThisMonth: z.object({
        calls: z.number(),
        failedCalls: z.number(),
        costUsd: z.number(),
        byFeature: z.array(
          z.object({
            feature: z.string(),
            calls: z.number(),
            costUsd: z.number(),
          }),
        ),
      }),
    }),
    read: async (api) => {
      const { settings: now, usage } = (await api.get(
        "/platform/ai-settings",
      )) as AiSettingsResponse;
      return {
        ...now,
        learnerComments: now.useLearnerComments,
        shareSummaries: now.shareConfusionSummaries,
        providers: now.providers.map((one) => ({ ...one, provider: one.id })),
        usedThisMonth: usage,
      };
    },
  }),
  defineRead({
    ...settings,
    permission: "chat.manage",
    action: "chat_settings",
    does: "The rules of the chat for the whole academy.",
    output: chatSettingsSchema,
    read: async (api) =>
      ((await api.get("/chat/settings")) as ChatSettingsResponse).settings,
  }),
  defineRead({
    ...settings,
    permission: "chat.manage",
    action: "notices_sender",
    does: "The name the academy's notices chat goes by.",
    output: z.object({ senderName: z.string(), academyName: z.string() }),
    read: async (api) => {
      const sender = (await api.get("/chat/notices-sender")) as NoticesSender;
      return { ...sender, senderName: sender.name };
    },
  }),
  defineRead({
    ...settings,
    action: "veo_agent_profile",
    does: "The name of the in-app agent, and whether it is ready.",
    output: z.object({ agentName: z.string().nullable(), ready: z.boolean() }),
    read: async (api) => {
      const info = (await api.get("/veo-agent")) as VeoAgentInfoResponse;
      return { agentName: info.agent?.name ?? null, ready: info.ready };
    },
  }),
];
