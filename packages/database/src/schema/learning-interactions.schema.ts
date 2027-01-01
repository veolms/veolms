import type { ColumnType, Generated } from "kysely";
import type { LessonNoteDoc } from "@veolms/contracts";

export type DiscussionEntryKind = "comment" | "question" | "note";
export type DiscussionVisibility = "public" | "unlisted" | "private";
export type InteractionStatus = "active" | "hidden" | "deleted";
export type EngagementTargetType = "thread" | "reply" | "note";
export type MentionSourceType = "thread" | "reply" | "note";
export type AttachmentKind = "image" | "screenshot" | "code" | "document";
export type AttachmentTargetType = "thread" | "reply" | "note";
export type AttachmentStatus = "uploading" | "ready" | "rejected" | "deleted";
export type ReportReason =
  | "spam"
  | "harassment"
  | "inappropriate"
  | "misinformation"
  | "copyright"
  | "other";
export type ReportStatus = "pending" | "reviewed" | "dismissed" | "actioned";
export type SuspensionScope = "commenting" | "qa" | "all";
export type DiscussionReactionType =
  "like" | "celebrate" | "support" | "love" | "insightful" | "funny";

export interface LearningThreadTable {
  id: string;
  academy_id: string;
  course_id: string;
  lesson_id: string | null;
  /** Set on a post about one coding question; it shows with that question. */
  question_assignment_id: Generated<string | null>;
  user_id: string;
  kind: DiscussionEntryKind;
  title: string | null;
  content: string;
  plain_text: string;
  timestamp_seconds: number | null;
  visibility: DiscussionVisibility;
  status: Generated<InteractionStatus>;
  is_locked: Generated<boolean>;
  /** Who locked the thread; only they or staff may unlock it. */
  locked_by_user_id: string | null;
  accepted_answer_id: string | null;
  likes_count: Generated<number>;
  replies_count: Generated<number>;
  /** Pinned to the top of its lesson's discussion by staff. */
  pinned_at: Date | null;
  pinned_by_user_id: string | null;
  /** The creator's heart: when and by whom it was given. */
  hearted_at: Date | null;
  hearted_by_user_id: string | null;
  /** The lab the post is about, if any. */
  coding_assignment_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LearningReplyTable {
  id: string;
  thread_id: string;
  parent_reply_id: string | null;
  reply_to_reply_id: string | null;
  reply_to_user_id: string | null;
  user_id: string;
  content: string;
  plain_text: string;
  timestamp_seconds: number | null;
  is_accepted: Generated<boolean>;
  status: Generated<InteractionStatus>;
  likes_count: Generated<number>;
  /** The creator's heart on a reply, as on a comment: when and by whom. */
  hearted_at: Date | null;
  hearted_by_user_id: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LearningLikeTable {
  id: string;
  user_id: string;
  target_type: EngagementTargetType;
  target_id: string;
  reaction_type: Generated<DiscussionReactionType>;
  created_at: Generated<Date>;
}

export interface LearningBookmarkTable {
  id: string;
  user_id: string;
  thread_id: string | null;
  note_id: string | null;
  created_at: Generated<Date>;
}

export interface LearningFollowTable {
  id: string;
  user_id: string;
  thread_id: string;
  created_at: Generated<Date>;
}

export interface LearningMentionTable {
  id: string;
  source_type: MentionSourceType;
  source_id: string;
  mentioned_user_id: string;
  created_at: Generated<Date>;
}

export interface LearningNoteTable {
  id: string;
  academy_id: string;
  user_id: string;
  course_id: string;
  lesson_id: string;
  timestamp_seconds: number | null;
  title: string | null;
  content: string;
  plain_text: string;
  /**
   * The note's document when written in the notes editor; `content` is then
   * its Markdown digest. Null for a note written in Markdown.
   */
  doc: ColumnType<
    LessonNoteDoc | null,
    string | null | undefined,
    string | null
  >;
  tags: Generated<string[]>;
  visibility: Generated<DiscussionVisibility>;
  /** Set when a moderator made the note private; it cannot be re-shared. */
  moderated_private_at: Date | null;
  likes_count: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LearningAttachmentTable {
  id: string;
  owner_id: string;
  target_type: AttachmentTargetType | null;
  target_id: string | null;
  kind: AttachmentKind;
  storage_key: string;
  file_name: string;
  file_url: string;
  mime_type: string;
  file_size: number;
  status: Generated<AttachmentStatus>;
  metadata: unknown | null;
  created_at: Generated<Date>;
}

export interface LearningReportTable {
  id: string;
  course_id: string | null;
  reporter_id: string;
  target_type: EngagementTargetType;
  target_id: string;
  reason: ReportReason;
  details: string | null;
  status: Generated<ReportStatus>;
  reviewed_by_user_id: string | null;
  action_taken: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LearningSuspensionTable {
  id: string;
  academy_id: string;
  course_id: string | null;
  user_id: string;
  suspended_by_user_id: string | null;
  scope: Generated<SuspensionScope>;
  reason: string;
  expires_at: Date | null;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LearningAuditLogTable {
  id: string;
  academy_id: string;
  course_id: string | null;
  actor_user_id: string | null;
  action: string;
  target_type: string;
  target_id: string;
  details: unknown | null;
  ip_address: string | null;
  created_at: Generated<Date>;
}
