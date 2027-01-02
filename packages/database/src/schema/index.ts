import type { Kysely, Transaction } from "kysely";
import type {
  EditorEmbedCodeTable,
  EditorTokenTable,
} from "./editor-tokens.schema.ts";

// Re-export all domain schema types
export * from "./auth.schema.ts";
export * from "./authorization.schema.ts";
export * from "./courses.schema.ts";
export * from "./course-lesson-notes.schema.ts";
export * from "./chapters.schema.ts";
export * from "./subtitles.schema.ts";
export * from "./media.schema.ts";
export * from "./commerce.schema.ts";
export * from "./learning-interactions.schema.ts";
export * from "./webhooks.schema.ts";
export * from "./outgoing-webhooks.schema.ts";
export * from "./notifications.schema.ts";
export * from "./json.schema.ts";
export * from "./quizzes.schema.ts";
export * from "./learning-goals.schema.ts";
export * from "./home-page.schema.ts";
export * from "./quotes.schema.ts";
export * from "./short-links.schema.ts";
export * from "./campaign-tracking.schema.ts";
export * from "./whatsapp.schema.ts";
export * from "./wishlist.schema.ts";
export * from "./certificates.schema.ts";
export * from "./learning-progress.schema.ts";
export * from "./support.schema.ts";
export * from "./tasks.schema.ts";
export * from "./workshops.schema.ts";
export * from "./marketing.schema.ts";
export * from "./image-uploads.schema.ts";
export * from "./chat.schema.ts";
export * from "./editor-tokens.schema.ts";
export * from "./coding-practice.schema.ts";
export * from "./coding-challenge.schema.ts";
export * from "./ai.schema.ts";
export * from "./veo-ai.schema.ts";
export * from "./question-generation.schema.ts";
export * from "./assistant.schema.ts";
export * from "./veo-agent.schema.ts";
export * from "./storage.schema.ts";
export * from "./ta-accounts.schema.ts";
export * from "./user-themes.schema.ts";

// Import table interfaces to assemble unified Database schema
import type {
  AcademyTable,
  UserTable,
  UserRoleTable,
  MenuTable,
  MenuPermissionTable,
  SessionTable,
  PendingDeviceSignInTable,
  OauthAccountTable,
  OtpCodeTable,
  PasskeyTable,
  UserTotpCredentialTable,
  MfaBackupCodeTable,
  WebauthnChallengeTable,
  UserAvatarTable,
  OauthNonceTable,
  ContactChangeTable,
} from "./auth.schema.ts";

import type {
  PermissionTable,
  RoleTable,
  RolePermissionTable,
  RoleAssignmentTable,
  FeatureTable,
  TeamInvitationTable,
  TeamInvitationRoleTable,
} from "./authorization.schema.ts";

import type {
  CourseTable,
  CategoryTable,
  CourseSectionTable,
  CourseLessonTable,
  CourseLessonContentTable,
  LessonResourceTable,
  CourseAccessRuleTable,
  CoursePricingTable,
  CourseSettingsTable,
  CourseIncludeTable,
  CourseIncludeOptionTable,
  CourseLinkTable,
  CourseDeletionJobTable,
  CourseDeletionStorageItemTable,
} from "./courses.schema.ts";
import type { CourseLessonNoteTable } from "./course-lesson-notes.schema.ts";
import type { LessonChapterTable } from "./chapters.schema.ts";
import type {
  LessonSegmentTable,
  LessonSubtitleTable,
} from "./subtitles.schema.ts";
import type {
  ImageJobTable,
  MediaAssetTable,
  MediaSourceTable,
  VideoJobTable,
  VideoOutputTable,
  YoutubeImportJobTable,
} from "./media.schema.ts";

import type {
  CourseBundleTable,
  CourseBundleItemTable,
  CartTable,
  CartItemTable,
  CouponTable,
  CouponDiscountRuleTable,
  CouponRedemptionTable,
  OrderTable,
  EmiPlanTable,
  EmiPlanPartTable,
  InvoiceNumberCounterTable,
  OrderItemTable,
  RefundHeldAccessTable,
  OrderItemCourseTable,
  PaymentTable,
  PaymentAttemptTable,
  RefundTable,
  AccessGrantTable,
  EnrollmentTable,
  CreatorPaymentConfigTable,
  RefundRequestTable,
  ManualPaymentRequestTable,
  CreditNoteTable,
} from "./commerce.schema.ts";

import type {
  LearningThreadTable,
  LearningReplyTable,
  LearningLikeTable,
  LearningBookmarkTable,
  LearningFollowTable,
  LearningMentionTable,
  LearningNoteTable,
  LearningAttachmentTable,
  LearningReportTable,
  LearningSuspensionTable,
  LearningAuditLogTable,
} from "./learning-interactions.schema.ts";

import type {
  WebhookEventTable,
  CallbackInboxTable,
  OutboxEventTable,
} from "./webhooks.schema.ts";
import type {
  CourseCompletionFillTable,
  CourseCompletionTable,
  OutgoingWebhookAttemptTable,
  OutgoingWebhookDeliveryTable,
  OutgoingWebhookEndpointTable,
  OutgoingWebhookEventTable,
} from "./outgoing-webhooks.schema.ts";
import type {
  NotificationTable,
  NotificationDeliveryTable,
  NotificationQuietHoursScheduleTable,
  NotificationQuietHoursOverrideTable,
  NotificationQuietHoursOccurrenceTable,
  NotificationDigestTable,
  NotificationPreferenceTable,
  EmailSuppressionTable,
  PushDeviceTable,
  PushDeliveryTable,
  PushActionTokenTable,
} from "./notifications.schema.ts";

import type {
  QuizTable,
  QuizVersionTable,
  QuizQuestionTable,
  QuizQuestionOptionTable,
  QuizAssignmentTable,
  CourseQuizPricingTable,
  CourseQuizAccessGrantTable,
  QuizAttemptTable,
  QuizAttemptAnswerTable,
} from "./quizzes.schema.ts";
import type {
  LearningDailyActivityTable,
  LearningDailyCourseActivityTable,
  LearningWatchAllowanceTable,
  UserLearningSettingsTable,
  UserLearningStreakTable,
} from "./learning-goals.schema.ts";
import type { HomePageSettingsTable } from "./home-page.schema.ts";
import type { PlatformSettingsTable } from "./platform-settings.schema.ts";
import type { LegalPageTable } from "./legal-pages.schema.ts";
import type { QuoteTable } from "./quotes.schema.ts";
import type { PageLinkTable, ShortLinkTable } from "./short-links.schema.ts";
import type { SelfHostStorageSettingsTable } from "./storage-settings.schema.ts";
import type {
  OrderSourceTable,
  SiteVisitTable,
} from "./campaign-tracking.schema.ts";
import type {
  WhatsAppCampaignRecipientTable,
  WhatsAppCampaignTable,
  WhatsAppContactTable,
  WhatsAppOptoutMarkerTable,
  WhatsAppTemplateMediaTable,
  WhatsAppTemplateTable,
  WhatsAppMessageTable,
  WhatsAppWebhookEventTable,
} from "./whatsapp.schema.ts";
import type {
  SupportAwayTable,
  SupportRouteTable,
  VeoAgentAuditTable,
  VeoAgentCorrectionTable,
  VeoAgentConversationTable,
  VeoAgentFeatureTable,
  VeoAgentJobTable,
  VeoAgentProposalTable,
  VeoAgentTeamMessageTable,
  VeoHelpAnswerTable,
} from "./veo-agent.schema.ts";
import type {
  AssistantCardTable,
  AssistantConversationTable,
  AssistantHeartbeatTable,
} from "./assistant.schema.ts";
import type {
  StorageEventTable,
  StorageRequestTable,
  StorageSettingsTable,
  UserStorageTable,
} from "./storage.schema.ts";
import type {
  StaffAuditEventTable,
  TaAccountTable,
} from "./ta-accounts.schema.ts";
import type {
  AccountDeactivationTable,
  AccountDeletionFileTable,
} from "./account-closing.schema.ts";
import type { UserThemeTable } from "./user-themes.schema.ts";
import type { UserSettingsTable } from "./user-settings.schema.ts";
import type { UserSettingsRevisionTable } from "./user-settings-revisions.schema.ts";
import type { WishlistItemTable } from "./wishlist.schema.ts";
import type {
  CertificateAcademySettingsTable,
  CertificateDesignTable,
  CertificateEventTable,
  CertificateTable,
  CertificateUnlockTable,
  CourseCertificateSettingsTable,
} from "./certificates.schema.ts";
import type {
  LearningProgressTable,
  LessonPlaybackRecordTable,
} from "./learning-progress.schema.ts";
import type {
  SupportAttachmentTable,
  SupportEventTable,
  SupportMessageTable,
  SupportTicketTable,
} from "./support.schema.ts";
import type {
  TaskAttachmentTable,
  TaskCommentTable,
  TaskEventTable,
  TaskForwardCardTable,
  TaskReminderRunTable,
  TaskTable,
} from "./tasks.schema.ts";
import type {
  WorkshopRegistrationTable,
  LiveAttendanceTable,
  WorkshopSessionTable,
  WorkshopTable,
} from "./workshops.schema.ts";
import type {
  MarketingEmailOptoutTable,
  MarketingOptoutMarkerTable,
  MarketingEmailRecipientTable,
  MarketingEmailTable,
  MarketingEmailTemplateTable,
  MarketingListPersonTable,
  MarketingListTable,
} from "./marketing.schema.ts";
import type { ImageUploadTable } from "./image-uploads.schema.ts";
import type {
  ChatHiddenMessageTable,
  ChatMemberTable,
  ChatMessageTable,
  ChatModerationLogTable,
  ChatProfileTable,
  ChatReceiptMarkTable,
  ChatReactionTable,
  ChatReportTable,
  ChatRestrictionTable,
  ChatRoomTable,
  ChatSettingsTable,
  ChatSpeechUsageTable,
  ChatStarTable,
  ChatTaskReminderRunTable,
  ChatTaskEventTable,
  ChatTaskTable,
  ChatScheduledMessageTable,
  ChatUploadTable,
  ChatUserBlockTable,
} from "./chat.schema.ts";
import type {
  CodingChallengeCompletionTable,
  CodingChallengeEnrolmentTable,
  CodingChallengeItemTable,
  CodingChallengeMockStartTable,
  CodingChallengePickTable,
  CodingQuickCheckTable,
  CodingChallengeSolveTable,
  CodingChallengeTable,
} from "./coding-challenge.schema.ts";
import type {
  CodingAssignmentTable,
  CodingDraftTable,
  CodingExerciseTable,
  CodingExerciseVersionTable,
  CodingLearnerStateTable,
  CodingSubmissionTable,
} from "./coding-practice.schema.ts";
import type {
  AiCustomModelTable,
  AiProviderKeyTable,
  AiSettingsTable,
  AiProviderHealthTable,
  AiUsageMonthlyTable,
  AiUsageTable,
} from "./ai.schema.ts";
import type {
  LessonConfusionSummaryTable,
  VeoAiToolCallTable,
  LearnerCodeTable,
  PendingActionTable,
  VeoAiDraftTable,
  AiAuthCodeTable,
  AiClientTable,
  AiConnectionTable,
  AiConnectionTokenTable,
} from "./veo-ai.schema.ts";
import type {
  QuestionGenerationItemTable,
  QuestionGenerationJobTable,
} from "./question-generation.schema.ts";

export interface Database {
  // Auth & Roles
  academy: AcademyTable;
  users: UserTable;
  roles: RoleTable;
  user_roles: UserRoleTable;
  menus: MenuTable;
  menu_permissions: MenuPermissionTable;
  permissions: PermissionTable;
  role_permissions: RolePermissionTable;
  role_assignments: RoleAssignmentTable;
  features: FeatureTable;
  team_invitations: TeamInvitationTable;
  team_invitation_roles: TeamInvitationRoleTable;
  sessions: SessionTable;
  editor_tokens: EditorTokenTable;
  editor_embed_codes: EditorEmbedCodeTable;
  pending_device_sign_ins: PendingDeviceSignInTable;
  oauth_accounts: OauthAccountTable;
  otp_codes: OtpCodeTable;
  contact_changes: ContactChangeTable;
  passkeys: PasskeyTable;
  user_totp_credentials: UserTotpCredentialTable;
  mfa_backup_codes: MfaBackupCodeTable;
  webauthn_challenges: WebauthnChallengeTable;
  user_avatars: UserAvatarTable;
  oauth_nonces: OauthNonceTable;

  // Courses & Curriculum
  courses: CourseTable;
  categories: CategoryTable;
  course_sections: CourseSectionTable;
  course_lessons: CourseLessonTable;
  course_lesson_contents: CourseLessonContentTable;
  course_lesson_notes: CourseLessonNoteTable;
  lesson_resources: LessonResourceTable;
  course_access_rules: CourseAccessRuleTable;
  course_pricing: CoursePricingTable;
  course_settings: CourseSettingsTable;
  course_includes: CourseIncludeTable;
  course_include_options: CourseIncludeOptionTable;
  course_links: CourseLinkTable;
  course_deletion_jobs: CourseDeletionJobTable;
  course_deletion_storage_items: CourseDeletionStorageItemTable;

  // Media & Video Processing
  media_assets: MediaAssetTable;
  image_jobs: ImageJobTable;
  video_outputs: VideoOutputTable;
  video_jobs: VideoJobTable;
  youtube_import_jobs: YoutubeImportJobTable;
  media_sources: MediaSourceTable;

  // Commerce, Orders & Payments
  course_bundles: CourseBundleTable;
  course_bundle_items: CourseBundleItemTable;
  carts: CartTable;
  cart_items: CartItemTable;
  coupons: CouponTable;
  coupon_discount_rules: CouponDiscountRuleTable;
  coupon_redemptions: CouponRedemptionTable;
  orders: OrderTable;
  emi_plans: EmiPlanTable;
  emi_plan_parts: EmiPlanPartTable;
  invoice_number_counters: InvoiceNumberCounterTable;
  order_items: OrderItemTable;
  order_item_courses: OrderItemCourseTable;
  refund_held_access: RefundHeldAccessTable;
  payments: PaymentTable;
  payment_attempts: PaymentAttemptTable;
  refunds: RefundTable;
  access_grants: AccessGrantTable;
  enrollments: EnrollmentTable;
  creator_payment_configs: CreatorPaymentConfigTable;
  refund_requests: RefundRequestTable;
  manual_payment_requests: ManualPaymentRequestTable;
  credit_notes: CreditNoteTable;

  // Learning Interactions
  learning_threads: LearningThreadTable;
  learning_replies: LearningReplyTable;
  learning_likes: LearningLikeTable;
  learning_bookmarks: LearningBookmarkTable;
  learning_follows: LearningFollowTable;
  learning_mentions: LearningMentionTable;
  learning_notes: LearningNoteTable;
  learning_attachments: LearningAttachmentTable;
  learning_reports: LearningReportTable;
  learning_suspensions: LearningSuspensionTable;
  learning_audit_logs: LearningAuditLogTable;

  // Webhooks & Outbox
  webhook_events: WebhookEventTable;
  callback_inbox: CallbackInboxTable;
  outbox_events: OutboxEventTable;
  outgoing_webhook_endpoints: OutgoingWebhookEndpointTable;
  outgoing_webhook_events: OutgoingWebhookEventTable;
  outgoing_webhook_deliveries: OutgoingWebhookDeliveryTable;
  outgoing_webhook_attempts: OutgoingWebhookAttemptTable;

  // Notifications
  notifications: NotificationTable;
  notification_deliveries: NotificationDeliveryTable;
  notification_preferences: NotificationPreferenceTable;
  notification_quiet_hours_schedules: NotificationQuietHoursScheduleTable;
  notification_quiet_hours_overrides: NotificationQuietHoursOverrideTable;
  notification_quiet_hours_occurrences: NotificationQuietHoursOccurrenceTable;
  notification_digests: NotificationDigestTable;
  email_suppressions: EmailSuppressionTable;
  push_devices: PushDeviceTable;
  push_deliveries: PushDeliveryTable;
  push_action_tokens: PushActionTokenTable;

  // Learner state
  quizzes: QuizTable;
  quiz_versions: QuizVersionTable;
  quiz_questions: QuizQuestionTable;
  quiz_question_options: QuizQuestionOptionTable;
  quiz_assignments: QuizAssignmentTable;
  course_quiz_pricing: CourseQuizPricingTable;
  course_quiz_access_grants: CourseQuizAccessGrantTable;
  quiz_attempts: QuizAttemptTable;
  quiz_attempt_answers: QuizAttemptAnswerTable;
  learning_daily_activity: LearningDailyActivityTable;
  learning_daily_course_activity: LearningDailyCourseActivityTable;
  learning_progress: LearningProgressTable;
  learning_watch_allowances: LearningWatchAllowanceTable;
  course_completions: CourseCompletionTable;
  course_completion_fill: CourseCompletionFillTable;
  lesson_playback_records: LessonPlaybackRecordTable;
  user_learning_settings: UserLearningSettingsTable;
  user_learning_streaks: UserLearningStreakTable;
  home_page_settings: HomePageSettingsTable;
  platform_settings: PlatformSettingsTable;
  legal_pages: LegalPageTable;
  quotes: QuoteTable;
  short_links: ShortLinkTable;
  page_links: PageLinkTable;
  site_visits: SiteVisitTable;
  order_sources: OrderSourceTable;

  // WhatsApp (Meta Cloud API)
  whatsapp_messages: WhatsAppMessageTable;
  whatsapp_webhook_events: WhatsAppWebhookEventTable;
  whatsapp_contacts: WhatsAppContactTable;
  whatsapp_optout_markers: WhatsAppOptoutMarkerTable;
  whatsapp_templates: WhatsAppTemplateTable;
  whatsapp_campaigns: WhatsAppCampaignTable;
  whatsapp_campaign_recipients: WhatsAppCampaignRecipientTable;
  whatsapp_template_media: WhatsAppTemplateMediaTable;
  wishlist_items: WishlistItemTable;

  // Course certificates
  certificates: CertificateTable;
  certificate_unlocks: CertificateUnlockTable;
  certificate_events: CertificateEventTable;
  course_certificate_settings: CourseCertificateSettingsTable;
  certificate_designs: CertificateDesignTable;
  certificate_academy_settings: CertificateAcademySettingsTable;

  // Support
  support_tickets: SupportTicketTable;
  support_messages: SupportMessageTable;
  support_attachments: SupportAttachmentTable;
  support_events: SupportEventTable;

  // Tasks
  tasks: TaskTable;
  task_events: TaskEventTable;
  task_comments: TaskCommentTable;
  task_attachments: TaskAttachmentTable;
  task_reminder_runs: TaskReminderRunTable;
  task_forward_cards: TaskForwardCardTable;

  // Assistants (chat members backed by an outside agent)
  assistant_conversations: AssistantConversationTable;
  assistant_cards: AssistantCardTable;
  assistant_heartbeats: AssistantHeartbeatTable;

  // The Veo Agent (tasks and tickets in plain words)
  veo_agent_conversations: VeoAgentConversationTable;
  veo_agent_proposals: VeoAgentProposalTable;
  veo_agent_features: VeoAgentFeatureTable;
  veo_agent_jobs: VeoAgentJobTable;
  veo_agent_team_messages: VeoAgentTeamMessageTable;
  veo_agent_audit: VeoAgentAuditTable;
  veo_agent_corrections: VeoAgentCorrectionTable;
  veo_help_answers: VeoHelpAnswerTable;
  support_routes: SupportRouteTable;
  support_away: SupportAwayTable;

  // Learners' storage space (limits, requests for more, changes)
  storage_settings: StorageSettingsTable;
  user_storage: UserStorageTable;
  storage_requests: StorageRequestTable;
  storage_events: StorageEventTable;

  // TA accounts (sign-in codes by chat) and what they did
  ta_accounts: TaAccountTable;
  staff_audit_events: StaffAuditEventTable;

  // Closing a learner's account
  account_deactivations: AccountDeactivationTable;
  account_deletion_files: AccountDeletionFileTable;

  // Learners' custom themes (per-owner, private)
  user_themes: UserThemeTable;

  // One settings.json per learner (the theme method is stored inside it)
  user_settings: UserSettingsTable;

  // Immutable theme settings snapshots, one per explicit Apply
  user_settings_revisions: UserSettingsRevisionTable;

  // Workshops
  workshops: WorkshopTable;
  workshop_sessions: WorkshopSessionTable;
  workshop_registrations: WorkshopRegistrationTable;

  // Email marketing
  marketing_emails: MarketingEmailTable;
  marketing_email_recipients: MarketingEmailRecipientTable;
  marketing_email_templates: MarketingEmailTemplateTable;
  marketing_email_optouts: MarketingEmailOptoutTable;
  marketing_optout_markers: MarketingOptoutMarkerTable;
  // People from outside the academy, for email and WhatsApp campaigns
  marketing_lists: MarketingListTable;
  marketing_list_people: MarketingListPersonTable;
  image_uploads: ImageUploadTable;
  live_attendance: LiveAttendanceTable;

  // Chat
  chat_settings: ChatSettingsTable;
  chat_rooms: ChatRoomTable;
  chat_members: ChatMemberTable;
  chat_messages: ChatMessageTable;
  chat_uploads: ChatUploadTable;
  chat_scheduled_messages: ChatScheduledMessageTable;
  chat_profiles: ChatProfileTable;
  chat_receipt_marks: ChatReceiptMarkTable;
  chat_reactions: ChatReactionTable;
  chat_stars: ChatStarTable;
  chat_tasks: ChatTaskTable;
  chat_task_events: ChatTaskEventTable;
  chat_task_reminder_runs: ChatTaskReminderRunTable;
  chat_speech_usage: ChatSpeechUsageTable;
  chat_hidden_messages: ChatHiddenMessageTable;
  chat_restrictions: ChatRestrictionTable;
  chat_user_blocks: ChatUserBlockTable;
  chat_reports: ChatReportTable;
  chat_moderation_log: ChatModerationLogTable;

  // Coding practice
  coding_exercises: CodingExerciseTable;
  coding_exercise_versions: CodingExerciseVersionTable;
  coding_assignments: CodingAssignmentTable;
  coding_drafts: CodingDraftTable;
  coding_submissions: CodingSubmissionTable;
  coding_learner_states: CodingLearnerStateTable;
  coding_challenges: CodingChallengeTable;
  coding_challenge_items: CodingChallengeItemTable;
  coding_challenge_enrolments: CodingChallengeEnrolmentTable;
  coding_challenge_completions: CodingChallengeCompletionTable;
  coding_challenge_mock_starts: CodingChallengeMockStartTable;
  coding_challenge_solves: CodingChallengeSolveTable;
  coding_challenge_picks: CodingChallengePickTable;
  coding_quick_checks: CodingQuickCheckTable;

  // AI features (shared settings and the usage ledger)
  ai_settings: AiSettingsTable;
  ai_usage: AiUsageTable;
  ai_usage_monthly: AiUsageMonthlyTable;
  ai_provider_health: AiProviderHealthTable;
  ai_provider_keys: AiProviderKeyTable;
  ai_custom_models: AiCustomModelTable;
  // VeoAI: what confuses each lecture's learners
  lesson_confusion_summaries: LessonConfusionSummaryTable;
  // VeoAI: every tool call, for the audit and the per-teacher limit
  veo_ai_tool_calls: VeoAiToolCallTable;
  learner_codes: LearnerCodeTable;
  pending_actions: PendingActionTable;
  veo_ai_drafts: VeoAiDraftTable;
  // VeoAI: staff's own AI apps, connected by a browser sign-in or a key
  ai_clients: AiClientTable;
  ai_auth_codes: AiAuthCodeTable;
  ai_connections: AiConnectionTable;
  ai_connection_tokens: AiConnectionTokenTable;
  // AI runs that write draft questions for a whole course
  question_generation_jobs: QuestionGenerationJobTable;
  question_generation_items: QuestionGenerationItemTable;

  // Derived from lesson descriptions
  lesson_chapters: LessonChapterTable;

  // Subtitle tracks for lesson videos
  lesson_subtitles: LessonSubtitleTable;
  lesson_segments: LessonSegmentTable;

  // Self-host web setup storage config
  self_host_storage_settings: SelfHostStorageSettingsTable;
}

export type PurchaseTable = OrderTable;
export type PurchaseItemTable = OrderItemTable;

/**
 * A query runner over the whole `Database` schema — either the top-level
 * connection or a `Kysely<Database>.transaction()` context.
 */
export type DatabaseExecutor = Kysely<Database> | Transaction<Database>;
