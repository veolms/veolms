import type {
  DiscussionAuthor,
  QuestionState,
  WorkspaceDiscussionAuthor,
} from "@veolms/contracts";
import { clampText } from "../../../../lib/text.ts";
import { coverCode, coverTitleCode } from "./cover-code.ts";
import { extractPlainText, mapAuthorRole, toDate } from "./discussion.utils.ts";

const ANONYMOUS_AUTHOR_NAME = "Anonymous Learner";

/**
 * The author columns every discussion query selects. They are all null when
 * the account behind a post is no longer active: the queries join active
 * users only, so the post stays visible while its author does not.
 */
export interface DiscussionAuthorRow {
  authorName: string | null;
  authorUsername: string | null;
  authorAvatarUrl: string | null;
}

export function presentWorkspaceAuthor(
  row: DiscussionAuthorRow,
): WorkspaceDiscussionAuthor {
  if (!row.authorUsername) {
    return {
      displayName: ANONYMOUS_AUTHOR_NAME,
      username: null,
      avatarUrl: null,
    };
  }
  return {
    displayName: row.authorName || ANONYMOUS_AUTHOR_NAME,
    username: row.authorUsername,
    avatarUrl: row.authorAvatarUrl,
  };
}

export function presentDiscussionAuthor(
  row: DiscussionAuthorRow & {
    authorRole: string | null;
    /** A team member's own badge ("Lead Engineer"). */
    authorTitle?: string | null;
  },
): DiscussionAuthor {
  return {
    ...presentWorkspaceAuthor(row),
    role: row.authorUsername ? mapAuthorRole(row.authorRole) : "Student",
    title: row.authorUsername ? (row.authorTitle ?? null) : null,
  };
}

/** Where a question stands. Undefined for anything that is not a question. */
export function threadQaStatus(row: {
  kind: string;
  acceptedAnswerId: string | null;
  repliesCount: number | null;
}): QuestionState | undefined {
  if (row.kind !== "question" && row.kind !== "qna") return undefined;
  if (row.acceptedAnswerId) return "solved";
  return Number(row.repliesCount || 0) > 0 ? "answered" : "open";
}

export function toIsoString(value: Date | string): string {
  return toDate(value).toISOString();
}

/**
 * A post as someone who has not solved its question reads it: no code and no
 * pictures. Their own post stays whole.
 */
export function coverPost<
  T extends {
    isOwn?: boolean;
    content: string;
    plainText: string;
    title?: string | null;
    attachments?: readonly { id: string }[];
  },
>(post: T): T & { coveredParts?: number } {
  if (post.isOwn) return post;
  const body = coverCode(post.content);
  const title = post.title ? coverTitleCode(post.title) : null;
  // One shown inside the text is already counted there.
  const attached = (post.attachments ?? []).filter(
    (attachment) => !post.content.includes(attachment.id),
  );
  const coveredParts =
    body.coveredParts + (title?.coveredParts ?? 0) + attached.length;
  const content = clampText(body.content, 20000);
  return {
    ...post,
    content,
    plainText: extractPlainText(content),
    ...(title ? { title: title.title } : {}),
    ...(post.attachments ? { attachments: [] } : {}),
    ...(coveredParts ? { coveredParts } : {}),
  };
}
