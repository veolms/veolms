import { practicePath } from "../coding-practice/lab/practicePaths";
import { getCoursePlayerPath } from "./coursePlayerNavigation";

/**
 * A comment's address: its lesson, with the comment at the top of the
 * discussion and highlighted (a reply shows within its comment). A post about
 * a coding question opens with that problem instead.
 */
export function discussionCommentPath({
  courseId,
  lessonId,
  threadId,
  replyId,
  codingAssignmentId,
  courseSlug,
}: {
  courseId: string;
  lessonId?: string | null;
  threadId: string;
  replyId?: string | null;
  codingAssignmentId?: string;
  courseSlug?: string;
}): string {
  if (codingAssignmentId && courseSlug) {
    const search = new URLSearchParams({
      panel: "discussion",
      thread: threadId,
      ...(replyId ? { reply: replyId } : {}),
    });
    return `${practicePath(courseSlug, codingAssignmentId)}?${search.toString()}`;
  }
  // By the course's id, the address changes while the lesson starts, and its
  // video is loaded twice.
  const basePath = getCoursePlayerPath(courseSlug ?? courseId, 1, {
    threadId,
    threadFocus: "comment",
    ...(replyId ? { threadReply: replyId } : {}),
  });
  if (!lessonId) return basePath;
  const [pathname, query = ""] = basePath.split("?", 2);
  const search = new URLSearchParams(query);
  search.set("lessonId", lessonId);
  return `${pathname}?${search.toString()}`;
}

/**
 * "Report" on a comment, reply or question: the Report a problem form, about
 * that post, with a link to it.
 */
export function reportPostPath({
  postPath,
  kind,
  authorName,
  courseId,
}: {
  postPath: string;
  kind: "comment" | "reply";
  authorName?: string | null;
  courseId?: string | null;
}): string {
  const label = `${kind === "reply" ? "Reply" : "Comment"}${authorName ? ` by ${authorName}` : ""}`;
  const params = new URLSearchParams({
    type: "problem",
    category: "post",
    from: postPath,
    fromLabel: label,
  });
  if (courseId) params.set("courseId", courseId);
  return `/support/new?${params.toString()}`;
}
