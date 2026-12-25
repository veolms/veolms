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
  homePageHeroVideoSchema,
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
  type HomePageSettingsResponse,
  type LegalPage,
  type LegalPagesResponse,
  type LearningThread,
  type PlatformSettingsResponse,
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
  ...now,
  action: "look_and_streak",
  does: "Change the look new visitors start with, or how much of the day's goal keeps a streak.",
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
  look: async () => ({ says: "Change the default look or the streak rule" }),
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
  action: "brand",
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
    hero: page.hero.partial(),
    heroVideo: homePageHeroVideoSchema,
    // Without the defaults: a field left out must not go back to one.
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
  action: "home_page",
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
    return {
      says: `Change the home page: ${Object.keys(after).join(", ")}`,
      before: { ...saved, updatedAt },
      after: after as Record<string, never>,
      warning: "Everyone sees it once the page is built again.",
    };
  },
  // The route saves the whole page.
  calls: (_input, { before, after }) => {
    const { updatedAt: _at, ...saved } = before!;
    return [
      {
        method: "PUT",
        path: "/home/page-settings",
        body: { ...saved, ...after },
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
      api.get(`/threads/${threadId}`) as Promise<LearningThread>,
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
        text: thread.content,
      },
      after: { comment: thread.content, do: what },
      warning: "Everyone who opens the site can read it with their name.",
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
});

/* ----------------------------------------------------------------- AI */

const AI = "/platform/ai-settings";
const aiNow = async ({ api }: LookContext) =>
  ((await api.get(AI)) as AiSettingsResponse).settings;
const budget = z.number().min(0).max(100_000);

const aiSettings = defineAction({
  ...now,
  action: "ai_settings",
  does: "Change the academy's own AI: on or off, its models, its effort, a lower monthly budget. learnerComments and shareSummaries can only be switched off here.",
  example: { effort: "low" as const },
  input: z
    .strictObject({
      enabled: z.boolean().optional(),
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
      after: given(input),
      warning:
        "The monthly budget is counted with these prices: a price that is too low lets more be spent.",
    };
  },
  calls: (body) => [{ method: "POST", path: "/platform/ai-models", body }],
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
    look: async (context) => ({
      says: words.says,
      before: { [field]: (await aiNow(context))[field] },
      after: { [field]: true },
      warning: words.warning,
    }),
    calls: () => [{ method: "PATCH", path: AI, body: { [field]: true } }],
  });

const learnerCommentsOn = switchOn(
  "ai_learner_comments_on",
  "useLearnerComments",
  {
    does: "Let the academy's own AI read learners' comments, without names, to find what is hard.",
    says: "Let the academy's AI read learners' comments",
    warning: "Their comments, without names, go to the academy's AI company.",
  },
);
const shareSummariesOn = switchOn(
  "ai_share_summaries_on",
  "shareConfusionSummaries",
  {
    does: "Let staff's own AI apps read the summaries of what learners find hard.",
    says: "Share summaries of what learners find hard with connected AI apps",
    warning:
      "The summaries go to the company of each AI app a staff person connects. They hold no names and no comment word for word.",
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
const { directPolicy, courseRetentionMonths, ...chatFields } =
  chatUpdateSettingsRequestSchema.shape;

const chatSettings = defineAction({
  ...chat,
  mode: "change",
  action: "chat_settings",
  does: "Change the chat's limits: private chat requests a day, helpers in a group, and speaking a message as text.",
  example: { maxHelpersPerRoom: 5 },
  input: z.strictObject(chatFields).refine(something, NOTHING),
  look: async () => ({ says: "Change the chat settings" }),
  calls: (body) => [{ method: "PATCH", path: "/chat/settings", body }],
});

const chatRules = defineAction({
  ...chat,
  mode: "confirm",
  proof: true,
  action: "chat_rules",
  does: "Change who learners may write to in private, or how many months course messages are kept.",
  example: { directPolicy: "staff_only" as const },
  input: z
    .strictObject({ directPolicy, courseRetentionMonths })
    .refine(something, NOTHING),
  look: async ({ api }, input) => {
    const { settings: old } = (await api.get(
      "/chat/settings",
    )) as ChatSettingsResponse;
    const shorter =
      input.courseRetentionMonths !== undefined &&
      input.courseRetentionMonths < old.courseRetentionMonths;
    return {
      says: "Change the chat rules for learners",
      before: {
        directPolicy: old.directPolicy,
        courseRetentionMonths: old.courseRetentionMonths,
      },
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
  mode: "change",
  action: "notices_sender_name",
  does: "Change the name the academy's notices chat goes by.",
  example: { senderName: "Example Academy" },
  input: z.strictObject({
    senderName: updateNoticesSenderRequestSchema.shape.name.unwrap(),
  }),
  look: async () => ({ says: "Rename the notices chat" }),
  calls: ({ senderName: name }) => [
    { method: "PATCH", path: "/chat/notices-sender", body: { name } },
  ],
});

const veoAgentName = defineAction({
  ...base,
  permission: "platform.branding.update",
  mode: "change",
  action: "veo_agent_name",
  does: "Change the name of the in-app agent.",
  example: { agentName: "Veo" },
  input: z.strictObject({
    agentName: assistantProfileRequestSchema.shape.name,
  }),
  look: async () => ({ says: "Rename the in-app agent" }),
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
