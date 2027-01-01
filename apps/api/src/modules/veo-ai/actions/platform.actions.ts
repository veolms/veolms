/**
 * What an admin's AI app may change in the platform's settings. What the
 * public sees waits for the click; money, privacy and learners' sign-in also
 * need a fresh proof. No field here takes a key, and the switch over all AI
 * apps is the person's own.
 */
import {
  aiCustomModelRequestSchema,
  aiEffortSettingSchema,
  aiModelIdSchema,
  aiProviderSchema,
  assistantProfileRequestSchema,
  chatUpdateSettingsRequestSchema,
  homePageFestiveSchema,
  homePageSettingsSchema,
  legalPageContentSchema,
  legalPageSlugSchema,
  platformInvoiceSettingsSchema,
  platformLearningSettingsSchema,
  platformSecuritySettingsSchema,
  updateAcademyBrandRequestSchema,
  updateNoticesSenderRequestSchema,
  updatePlatformSettingsRequestSchema,
  type AcademyBrandResponse,
  type AiSettingsResponse,
  type ChatSettingsResponse,
  type HomePageDiscussionListResponse,
  type HomePageLessonVideoOptionsResponse,
  type HomePageSettingsResponse,
  type LegalPage,
  type LegalPagesResponse,
  type LearningThread,
  type NoticesSender,
  type PlatformSettingsResponse,
  type StaticSiteRebuildStatus,
  type VeoAgentInfoResponse,
  type TestAiConnectionResponse,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { defineAction, type LookContext } from "./action.ts";
import { EXAMPLE, id } from "./course-looks.ts";

const refuse = (code: string, message: string, status = 409) =>
  new AppError(status, code, message);

const base = { door: "platform_change", platformWide: true } as const;
const settings = { ...base, permission: "platform.settings.update" } as const;
const now = { ...settings, mode: "change" } as const;
const asked = { ...settings, mode: "confirm" } as const;
const proven = { ...asked, proof: true } as const;

const something = (input: object) =>
  Object.values(input).some((value) => value !== undefined);
const NOTHING = "Say what to change.";
/** Only what was given: a field that is not named stays as it is. */
const given = <Fields extends object>(fields: Fields) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Fields;

/* ------------------------------------------------- platform settings */

const platformNow = async ({ api }: LookContext) =>
  (await api.get("/platform/settings")) as PlatformSettingsResponse;
const SETTINGS = "/platform/settings";

const look = updatePlatformSettingsRequestSchema.shape.appearance.unwrap();
const lookAndStreak = defineAction({
  ...settings,
  mode: "live",
  action: "look_and_streak",
  does: "Change the look new visitors start with, or how much of the day's goal keeps a streak. The streak rule waits for a Confirm.",
  example: { streakThresholdPercent: 60 },
  input: z
    .strictObject({
      ...look.shape,
      streakThresholdPercent:
        platformLearningSettingsSchema.shape.streakThresholdPercent
          .unwrap()
          .optional(),
    })
    .refine(something, NOTHING),
  look: async (context, input) => {
    const { appearance, learning } = (await platformNow(context)).settings;
    return {
      says: "Change the default look or the streak rule",
      live: input.streakThresholdPercent !== undefined,
      before: { ...appearance, ...learning },
      after: given(input),
      warning: "Learners' streaks are counted by the new rule from now on.",
    };
  },
  calls: ({ streakThresholdPercent, ...appearance }) => [
    {
      method: "PATCH",
      path: SETTINGS,
      body: {
        ...(something(appearance) ? { appearance } : {}),
        ...(streakThresholdPercent === undefined
          ? {}
          : { learning: { streakThresholdPercent } }),
      },
    },
  ],
});

const learnerSecurity = defineAction({
  ...proven,
  action: "learner_security",
  does: "Change the rules for learners: a checked phone before joining a course, how many devices, how many videos at once. null is no limit.",
  example: { maxDevicesPerStudent: 2 },
  input: platformSecuritySettingsSchema
    .omit({ allowAiApps: true })
    .partial()
    .refine(something, NOTHING),
  look: async (context, input) => {
    const { security } = (await platformNow(context)).settings;
    return {
      says: "Change the rules for learners' sign-in and devices",
      before: { ...security },
      after: given(input),
      warning: "It counts for every learner at once.",
    };
  },
  calls: (security) => [
    { method: "PATCH", path: SETTINGS, body: { security } },
  ],
});

const invoiceShape = platformInvoiceSettingsSchema.omit({
  logoUrl: true,
}).shape;
const invoiceDetails = defineAction({
  ...proven,
  action: "invoice_details",
  does: "Change what stands on learners' invoices: company, address, GST, number prefix and notes.",
  example: { companyName: "Example Ltd" },
  input: z
    .strictObject({
      ...invoiceShape,
      gstEnabled: invoiceShape.gstEnabled.unwrap(),
      gstRatePercent: invoiceShape.gstRatePercent.unwrap(),
    })
    .partial()
    .refine(something, NOTHING),
  look: async (context, input) => {
    const { invoice } = (await platformNow(context)).settings;
    const { logoUrl: _logo, ...before } = invoice;
    return {
      says: "Change the invoice details",
      before,
      after: given(input),
      warning: "New invoices carry it from now on.",
    };
  },
  // All of them: the route sets GST off when it is left out.
  calls: (input, { before }) => [
    {
      method: "PATCH",
      path: SETTINGS,
      body: { invoice: { ...before, ...given(input) } },
    },
  ],
});

const brand = defineAction({
  ...asked,
  permission: "platform.branding.update",
  action: "edit_brand",
  does: "Change the academy's name. Its logo is changed in ProCodrr.",
  example: { academyName: "Example Academy" },
  input: z.strictObject({
    academyName: updateAcademyBrandRequestSchema.shape.name,
  }),
  look: async ({ api }, { academyName }) => ({
    says: `Change the academy's name to "${academyName}"`,
    before: {
      academyName: ((await api.get("/academy/brand")) as AcademyBrandResponse)
        .name,
    },
    after: { academyName },
    warning: "It is on every page, email and certificate.",
  }),
  calls: ({ academyName }) => [
    { method: "PUT", path: "/academy/brand", body: { name: academyName } },
  ],
});

/* ---------------------------------------------------------- home page */

const page = homePageSettingsSchema.shape;
const festive = homePageFestiveSchema.shape;
const homePageInput = z
  .strictObject({
    // Without the defaults: a field left out must not go back to one.
    hero: page.hero
      .extend({ eyebrow: page.hero.shape.eyebrow.unwrap() })
      .partial(),
    // An uploaded video is chosen in ProCodrr, where the person sees it.
    heroVideo: z.discriminatedUnion("source", [
      z.strictObject({ source: z.literal("default") }),
      z.strictObject({
        source: z.literal("lesson"),
        courseId: id,
        lessonId: id,
      }),
    ]),
    festive: z
      .strictObject({
        ...festive,
        theme: festive.theme.unwrap(),
        year: festive.year.unwrap(),
        couponNote: festive.couponNote.unwrap(),
        align: festive.align.unwrap(),
      })
      .partial(),
    highlights: page.highlights.partial(),
    popularCourses: page.popularCourses.partial(),
    freeCourses: page.freeCourses.partial(),
    discussions: page.discussions
      .pick({ visible: true, title: true })
      .partial(),
  })
  .partial()
  .refine(something, NOTHING);

const homePage = defineAction({
  ...asked,
  permission: "platform.homepage.update",
  action: "edit_home_page",
  does: "Change parts of the public home page. A part or field left out stays; saving is publishing.",
  example: { hero: { headline: "Learn In Depth." } } as z.output<
    typeof homePageInput
  >,
  input: homePageInput,
  look: async ({ api }, input) => {
    const { settings: saved, updatedAt } = (await api.get(
      "/home/page-settings",
    )) as HomePageSettingsResponse;
    const after = Object.fromEntries(
      Object.entries(given(input)).map(([part, fields]) => [
        part,
        part === "heroVideo"
          ? fields
          : { ...saved[part as keyof typeof saved], ...given(fields) },
      ]),
    );
    const says = `Change the home page: ${Object.keys(after).join(", ")}`;
    let page = says;
    if (input.heroVideo?.source === "lesson") {
      const { courseId, lessonId } = input.heroVideo;
      const { lessons } = (await api.get(
        `/home/page-settings/options/courses/${courseId}/lessons`,
      )) as HomePageLessonVideoOptionsResponse;
      const lesson = lessons.find((one) => one.id === lessonId);
      if (!lesson)
        throw refuse("NOT_FOUND", "This course has no such video.", 404);
      page = `${says}. Its video: lesson ${lesson.number}, "${lesson.title}"`;
    }
    return {
      says,
      page,
      before: { ...saved, updatedAt },
      after: after as Record<string, never>,
      warning: "Everyone sees it once the page is built again.",
    };
  },
  // The route saves the whole page.
  calls: (_input, { before, after }) => {
    const { updatedAt: expectedUpdatedAt, ...saved } = before!;
    return [
      {
        method: "PUT",
        path: "/home/page-settings",
        body: { ...saved, ...after, expectedUpdatedAt },
      },
    ];
  },
});

const homeDiscussion = defineAction({
  ...asked,
  permission: "platform.homepage.update",
  action: "home_discussion",
  does: "Put a learner's comment on the home page (add), take it off (remove), or hide and show it there.",
  example: { threadId: EXAMPLE, do: "add" as const },
  input: z.strictObject({
    threadId: id,
    do: z.enum(["add", "remove", "hide", "show"]),
  }),
  look: async ({ api }, { threadId, do: what }) => {
    const [thread, list] = await Promise.all([
      (api.get(`/threads/${threadId}`) as Promise<LearningThread>).catch(
        (error: unknown) => {
          // Deleted meanwhile: it can still be taken off the page.
          if (
            (what === "remove" || what === "hide") &&
            error instanceof AppError &&
            error.statusCode < 500
          )
            return null;
          throw error;
        },
      ),
      api.get(
        "/home/page-settings/discussions",
      ) as Promise<HomePageDiscussionListResponse>,
    ]);
    return {
      says: `Home page, a learner's comment: ${what}`,
      before: {
        listed: list.pinnedThreadIds.includes(threadId),
        hidden: list.hiddenThreadIds.includes(threadId),
        // Under another name than below, or the page would leave it out.
        text: thread?.content ?? null,
      },
      after: { comment: thread?.content ?? null, do: what },
      warning:
        what === "add" || what === "show"
          ? "Everyone who opens the site can read it with their name."
          : "It is no longer on the home page. The comment itself stays.",
    };
  },
  calls: ({ threadId, do: action }) => [
    {
      method: "POST",
      path: `/home/page-settings/discussions/${threadId}`,
      body: { action },
    },
  ],
});

/* -------------------------------------------------------- legal pages */

const legalNow = async ({ api }: LookContext, slug: LegalPage["slug"]) =>
  ((await api.get("/platform/legal-pages")) as LegalPagesResponse).pages.find(
    (one) => one.slug === slug,
  );

const edits = z
  .array(z.strictObject({ old: z.string().min(1), new: z.string() }))
  .min(1)
  .max(50);
/** Each old text must be in it exactly once, or the wrong place changes. */
const edited = (text: string, changes: z.infer<typeof edits>) =>
  changes.reduce((whole, change) => {
    const parts = whole.split(change.old);
    if (parts.length === 1)
      throw refuse("TEXT_NOT_FOUND", `Not in the page: "${change.old}".`);
    if (parts.length > 2)
      throw refuse(
        "TEXT_NOT_UNIQUE",
        `More than once in the page: "${change.old}". Give more of the text around it.`,
      );
    return parts.join(change.new);
  }, text);

const legalPageSave = defineAction({
  ...asked,
  action: "legal_page_save",
  does: "Change a legal page: its titles, its whole text (markdown), or only pieces of it with edits. A page that shows its built-in text needs every field.",
  example: {
    slug: "terms" as const,
    edits: [{ old: "two days", new: "one day" }],
  },
  input: legalPageContentSchema
    .partial()
    .extend({ slug: legalPageSlugSchema, edits: edits.optional() })
    .refine(({ slug: _slug, ...input }) => something(input), NOTHING)
    .refine((input) => !(input.markdown && input.edits), {
      message: "Give markdown or edits, not both.",
    }),
  look: async (context, { slug, edits: changes, ...fields }) => {
    const saved = await legalNow(context, slug);
    if (changes && !saved)
      throw refuse(
        "BUILT_IN_TEXT",
        "This page shows its built-in text, so there is nothing to edit. Give every field.",
      );
    const next = legalPageContentSchema.safeParse({
      ...legalPageContentSchema.strip().safeParse(saved).data,
      ...given(fields),
      ...(changes ? { markdown: edited(saved!.markdown, changes) } : {}),
    });
    if (!next.success)
      throw refuse(
        "VALIDATION_ERROR",
        "This page has no saved text yet, or a field is too long. Give title, description, heading, effective and markdown.",
        400,
      );
    return {
      says: `Change the page "${slug}"`,
      before: saved ? { ...saved } : {},
      after: next.data,
      warning: "Everyone sees it once the page is built again.",
    };
  },
  calls: ({ slug }, { after }) => [
    { method: "PUT", path: `/platform/legal-pages/${slug}`, body: after! },
  ],
});

const legalPageReset = defineAction({
  ...proven,
  removes: true,
  action: "legal_page_reset",
  does: "Throw a legal page's saved text away: it shows the built-in text again.",
  example: { slug: "terms" as const },
  input: z.strictObject({ slug: legalPageSlugSchema }),
  look: async (context, { slug }) => {
    const saved = await legalNow(context, slug);
    if (!saved)
      throw refuse("BUILT_IN_TEXT", "This page shows its built-in text now.");
    return {
      says: `Set the page "${slug}" back to its built-in text`,
      before: { ...saved },
      after: { markdown: "the built-in text" },
      warning: "The saved text is deleted. This cannot be undone.",
    };
  },
  calls: ({ slug }) => [
    { method: "DELETE", path: `/platform/legal-pages/${slug}` },
  ],
});

const siteRebuild = defineAction({
  ...now,
  action: "site_rebuild",
  does: "Build all public pages again from what is saved. At most twice a day.",
  example: {},
  perDay: { limit: 2, by: "person" },
  input: z.strictObject({}),
  look: async () => ({ says: "Build the public pages again" }),
  calls: () => [{ method: "POST", path: "/platform/static-pages/rebuild" }],
  answer: ([answer]) => ({
    done: true as const,
    status: (answer as StaticSiteRebuildStatus).status,
  }),
  output: z.object({ done: z.literal(true), status: z.string() }),
});

/* ----------------------------------------------------------------- AI */

const AI = "/platform/ai-settings";
const aiNow = async ({ api }: LookContext) =>
  ((await api.get(AI)) as AiSettingsResponse).settings;
const budget = z.number().min(0).max(100_000);

const aiSettings = defineAction({
  ...now,
  action: "edit_ai_settings",
  does: "Make the academy's own AI do less: switch it off, lower its monthly budget, or stop it reading learners' comments or sharing summaries. ai_setup does the rest.",
  example: { monthlyBudgetUsd: 20 },
  input: z
    .strictObject({
      enabled: z.literal(false).optional(),
      monthlyBudgetUsd: budget.optional(),
      learnerComments: z.literal(false).optional(),
      shareSummaries: z.literal(false).optional(),
    })
    .refine(something, NOTHING),
  look: async (context, { monthlyBudgetUsd }) => {
    if (monthlyBudgetUsd !== undefined) {
      const { monthlyBudgetUsd: old } = await aiNow(context);
      if (old !== null && monthlyBudgetUsd > old)
        throw refuse(
          "NEEDS_CONFIRM",
          "That is more than the budget now. ai_budget_raise asks the person.",
        );
    }
    return { says: "Change the academy's AI settings" };
  },
  calls: ({ learnerComments, shareSummaries, ...body }) => [
    {
      method: "PATCH",
      path: AI,
      body: {
        ...body,
        useLearnerComments: learnerComments,
        shareConfusionSummaries: shareSummaries,
      },
    },
  ],
});

const aiSetup = defineAction({
  ...proven,
  action: "ai_setup",
  does: "Turn the academy's own AI on, or change its models or how hard they think.",
  example: { effort: "low" as const },
  input: z
    .strictObject({
      enabled: z.literal(true).optional(),
      model: aiModelIdSchema.optional(),
      tierModels: z
        .strictObject({
          economy: aiModelIdSchema.optional(),
          balanced: aiModelIdSchema.optional(),
          best: aiModelIdSchema.optional(),
        })
        .optional(),
      gradingModel: aiModelIdSchema.optional(),
      effort: aiEffortSettingSchema.optional(),
    })
    .refine(something, NOTHING),
  look: async (context, input) => {
    const old = await aiNow(context);
    const { tierModels } = input;
    return {
      says: input.enabled
        ? "Turn the academy's AI on"
        : "Change the models of the academy's AI",
      before: {
        enabled: old.enabled,
        model: old.model,
        tierModels: old.tierModels,
        gradingModel: old.gradingModel,
        effort: old.effort,
        monthlyBudgetUsd: old.monthlyBudgetUsd,
        learnersComments: old.useLearnerComments,
      },
      after: {
        ...given(input),
        ...(tierModels
          ? { tierModels: { ...old.tierModels, ...given(tierModels) } }
          : {}),
      },
      warning: [
        old.monthlyBudgetUsd === null
          ? "There is no monthly budget, so nothing stops the spending."
          : `The monthly budget is $${old.monthlyBudgetUsd}.`,
        input.enabled && old.useLearnerComments
          ? "With it on, learners' comments also go to the academy's AI company."
          : "",
        tierModels?.balanced && !tierModels.economy
          ? "The economy model changes with it, to the cheapest of the same company."
          : "",
      ]
        .join(" ")
        .trim(),
    };
  },
  calls: (body) => [{ method: "PATCH", path: AI, body }],
});

const aiBudgetRaise = defineAction({
  ...proven,
  action: "ai_budget_raise",
  does: "Set a higher monthly budget for the academy's AI, in dollars; null is no limit.",
  example: { monthlyBudgetUsd: 40 },
  input: z.strictObject({ monthlyBudgetUsd: budget.nullable() }),
  look: async (context, { monthlyBudgetUsd }) => {
    const { monthlyBudgetUsd: old } = await aiNow(context);
    const shown = (value: number | null) => value ?? "no limit";
    return {
      says: `Set the academy's AI budget to ${monthlyBudgetUsd === null ? "no limit" : `$${monthlyBudgetUsd} a month`}`,
      before: { monthlyBudgetUsd: shown(old) },
      after: { monthlyBudgetUsd: shown(monthlyBudgetUsd) },
    };
  },
  calls: (body) => [{ method: "PATCH", path: AI, body }],
});

const modelShape = aiCustomModelRequestSchema.shape;
const aiModelAdd = defineAction({
  ...proven,
  action: "ai_model_add",
  does: "Add a model to the academy's AI with its prices in dollars per million tokens. The same id again changes it.",
  example: {
    id: "claude-example",
    provider: "anthropic" as const,
    label: "Example",
    inputUsdPerMillion: 1,
    outputUsdPerMillion: 5,
  },
  input: z.strictObject({
    ...modelShape,
    cacheReadUsdPerMillion: modelShape.cacheReadUsdPerMillion
      .unwrap()
      .optional(),
    effort: modelShape.effort.unwrap().optional(),
  }),
  look: async (context, input) => {
    const old = (await aiNow(context)).models.find(
      (one) => one.id === input.id,
    );
    return {
      says: `Add the AI model "${input.label}"`,
      before: old ? { ...old } : {},
      // The route sets what is left out back to its defaults.
      after: {
        cacheReadUsdPerMillion: old?.cacheReadUsdPerMillion ?? 0,
        effort: old?.effort ?? true,
        ...given(input),
      },
      warning:
        "The monthly budget is counted with these prices: a price that is too low lets more be spent.",
    };
  },
  calls: (_input, { after }) => [
    { method: "POST", path: "/platform/ai-models", body: after! },
  ],
});

const aiModelRemove = defineAction({
  ...asked,
  removes: true,
  action: "ai_model_remove",
  does: "Take a model away that an admin added.",
  example: { modelId: "claude-example" },
  input: z.strictObject({ modelId: aiModelIdSchema }),
  look: async (context, { modelId }) => {
    const old = (await aiNow(context)).models.find(
      (one) => one.id === modelId && one.custom,
    );
    if (!old)
      throw refuse("NOT_FOUND", "No admin added a model with this id.", 404);
    return {
      says: `Take the AI model "${old.label}" away`,
      before: { ...old },
      after: { label: null },
      warning:
        "Where it is chosen, the usual model takes over. A built-in model gets its usual prices back.",
    };
  },
  calls: ({ modelId }) => [
    {
      method: "DELETE",
      path: `/platform/ai-models/${encodeURIComponent(modelId)}`,
    },
  ],
});

const switchOn = (
  action: "ai_learner_comments_on" | "ai_share_summaries_on",
  field: "useLearnerComments" | "shareConfusionSummaries",
  words: { does: string; says: string; warning: string },
) =>
  defineAction({
    ...proven,
    action,
    does: words.does,
    example: {},
    input: z.strictObject({}),
    look: async (context) => {
      const { useLearnerComments, shareConfusionSummaries } =
        await aiNow(context);
      return {
        says: words.says,
        before: { useLearnerComments, shareConfusionSummaries },
        after: { [field]: true },
        warning: `${words.warning}${
          field === "useLearnerComments" && shareConfusionSummaries
            ? " Sharing is on, so summaries of them go to staff's connected AI apps again too."
            : ""
        } A name that ProCodrr does not know can stay in the text.`,
      };
    },
    calls: () => [{ method: "PATCH", path: AI, body: { [field]: true } }],
  });

const learnerCommentsOn = switchOn(
  "ai_learner_comments_on",
  "useLearnerComments",
  {
    does: "Let the academy's own AI read learners' comments, without names, to find what is hard.",
    says: "Let the academy's AI read learners' comments",
    warning:
      "Their comments go to the academy's AI company, without the names of learners.",
  },
);
const shareSummariesOn = switchOn(
  "ai_share_summaries_on",
  "shareConfusionSummaries",
  {
    does: "Let staff's own AI apps read the summaries of what learners find hard.",
    says: "Share summaries of what learners find hard with connected AI apps",
    warning:
      "The summaries go to the company of each AI app a staff person connects.",
  },
);

const aiTest = defineAction({
  ...now,
  action: "ai_test",
  does: "Try the academy's AI with one tiny paid call. Why it failed is said in ProCodrr, under Platform, AI.",
  example: {},
  perDay: { limit: 20, by: "person" },
  input: z.strictObject({
    provider: aiProviderSchema.optional(),
    model: aiModelIdSchema.optional(),
  }),
  look: async () => ({ says: "Try the academy's AI" }),
  calls: (body) => [{ method: "POST", path: `${AI}/test`, body }],
  // Not the provider's own words: they can repeat a part of the key.
  answer: ([result]) => {
    const { ok, model, ms } = result as TestAiConnectionResponse;
    return { done: true as const, works: ok, model, ms };
  },
  output: z.object({
    done: z.literal(true),
    works: z.boolean(),
    model: z.string(),
    ms: z.number(),
  }),
});

/* --------------------------------------------------------------- chat */

const chat = { ...base, permission: "chat.manage" } as const;
const {
  maxHelpersPerRoom,
  speechKeyterms,
  maxScheduledPerPerson,
  ...chatRuleFields
} = chatUpdateSettingsRequestSchema.shape;

const chatSettings = defineAction({
  ...chat,
  mode: "change",
  action: "edit_chat_settings",
  does: "Change how many helpers a group may have, how many messages a team member may have waiting to be sent later, or the words the speech service should spell right.",
  example: { maxHelpersPerRoom: 5 },
  input: z
    .strictObject({ maxHelpersPerRoom, speechKeyterms, maxScheduledPerPerson })
    .refine(something, NOTHING),
  look: async () => ({ says: "Change the chat settings" }),
  calls: (body) => [{ method: "PATCH", path: "/chat/settings", body }],
});

const chatRules = defineAction({
  ...chat,
  mode: "confirm",
  proof: true,
  action: "chat_rules",
  does: "Change who learners may write to in private and how often a day, how many months course messages are kept, or the paid speech service for staff.",
  example: { directPolicy: "staff_only" as const },
  input: z.strictObject(chatRuleFields).refine(something, NOTHING),
  look: async ({ api }, input) => {
    const { settings: old } = (await api.get(
      "/chat/settings",
    )) as ChatSettingsResponse;
    const shorter =
      input.courseRetentionMonths !== undefined &&
      input.courseRetentionMonths < old.courseRetentionMonths;
    return {
      says: "Change the chat rules for learners",
      before: { ...old },
      after: given(input),
      warning: shorter
        ? `Course messages older than ${input.courseRetentionMonths} months are deleted. This cannot be undone.`
        : "It counts for every learner at once.",
    };
  },
  calls: (body) => [{ method: "PATCH", path: "/chat/settings", body }],
});

const noticesSenderName = defineAction({
  ...chat,
  mode: "confirm",
  action: "notices_sender_name",
  does: "Change the name the academy's notices chat goes by.",
  example: { senderName: "Example Academy" },
  input: z.strictObject({
    senderName: updateNoticesSenderRequestSchema.shape.name.unwrap(),
  }),
  look: async ({ api }, { senderName }) => ({
    says: `Rename the notices chat to "${senderName}"`,
    before: {
      senderName: ((await api.get("/chat/notices-sender")) as NoticesSender)
        .name,
    },
    after: { senderName },
  }),
  calls: ({ senderName: name }) => [
    { method: "PATCH", path: "/chat/notices-sender", body: { name } },
  ],
});

const veoAgentName = defineAction({
  ...base,
  permission: "platform.branding.update",
  mode: "confirm",
  action: "veo_agent_name",
  does: "Change the name of the in-app agent.",
  example: { agentName: "Veo" },
  input: z.strictObject({
    agentName: assistantProfileRequestSchema.shape.name,
  }),
  look: async ({ api }, { agentName }) => {
    const { agent } = (await api.get("/veo-agent")) as VeoAgentInfoResponse;
    if (!agent)
      throw refuse("AGENT_OFF", "The in-app agent is off, so it has no name.");
    return {
      says: `Rename the in-app agent to "${agentName}"`,
      before: { agentName: agent.name },
      after: { agentName },
    };
  },
  calls: ({ agentName: name }) => [
    { method: "PATCH", path: "/veo-agent/profile", body: { name } },
  ],
});

export const PLATFORM_ACTIONS = [
  lookAndStreak,
  learnerSecurity,
  invoiceDetails,
  brand,
  homePage,
  homeDiscussion,
  legalPageSave,
  legalPageReset,
  siteRebuild,
  aiSettings,
  aiSetup,
  aiBudgetRaise,
  aiModelAdd,
  aiModelRemove,
  learnerCommentsOn,
  shareSummariesOn,
  aiTest,
  chatSettings,
  chatRules,
  noticesSenderName,
  veoAgentName,
];
