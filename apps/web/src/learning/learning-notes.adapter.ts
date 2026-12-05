import type { LearningNote } from "@veolms/contracts";
import type { Comment } from "./CommentCard";
import { createDiscussionDraft } from "./discussion-editor/types";
import {
  getClientEntityId,
  getServerEntityId,
  isPendingClientEntity,
} from "../services/learning-interactions/interaction-entities";
import { formatTimeAgo } from "../lib/timeAgo";

/** "2 hours ago", "1.5 months ago": see lib/timeAgo. */
export function formatRelativeTime(dateInput: string | Date): string {
  return formatTimeAgo(dateInput);
}

export function adaptLearningNoteToComment(
  note: LearningNote,
  currentUserName?: string,
  currentUserAvatar?: string,
  currentUserId?: string,
): Comment {
  const contentDraft = createDiscussionDraft(note.content);
  if (note.plainText) {
    contentDraft.plainText = note.plainText;
  }
  // A note written in the notes editor is drawn from its document; its
  // `content` is the digest, kept for search, copying and the fallback.
  if (note.doc) {
    contentDraft.noteDoc = note.doc;
    contentDraft.noteAttachments = note.attachments ?? [];
  }

  // Derive ownership primarily from note.isOwn with userId comparison as fallback
  const isOwn =
    note.isOwn ??
    (currentUserId ? String(note.userId) === String(currentUserId) : false);

  const name =
    note.authorName?.trim() ||
    note.authorUsername?.trim() ||
    (isOwn && currentUserName?.trim() ? currentUserName.trim() : "Learner");

  // Real note author avatar if DTO provides one, else current user avatar if own, else safe fallback
  const avatar =
    note.authorAvatarUrl ||
    (isOwn && currentUserAvatar ? currentUserAvatar : "");

  return {
    id: getClientEntityId(note),
    clientId: getClientEntityId(note),
    serverId: getServerEntityId(note),
    creationStatus: isPendingClientEntity(note) ? "pending" : "confirmed",
    name,
    // Shown under the name and linking to the author's profile, as on a
    // comment.
    authorUsername: note.authorUsername?.trim() || undefined,
    time: formatRelativeTime(note.createdAt),
    avatar,
    text: note.plainText || note.content,
    content: contentDraft,
    visibility: note.visibility || "private",
    likes: note.likesCount ?? 0,
    liked: Boolean(note.isLiked),
    userReaction: note.userReaction ?? (note.isLiked ? "like" : null),
    topReactions: note.topReactions ?? (note.likesCount ? ["like"] : []),
    isBookmarked: Boolean(note.isBookmarked),
    replies: note.repliesCount ?? 0,
    entryKind: "note",
    isOwn,
    createdAt: note.createdAt,
    timestampSeconds: note.timestampSeconds ?? null,
    attachments: note.attachments || [],
  };
}
