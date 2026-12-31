import type { QueryClient } from "@tanstack/react-query";
import { learningInteractionKeys } from "../learning-interactions";

export const questionPostsKeys = {
  // Under "hub-threads", so likes, bookmarks, follows, locks, edits, reply
  // counts and deletions patch these lists like the other thread lists.
  // Nothing inserts new posts into a "hub-threads" list.
  all: [...learningInteractionKeys.all, "hub-threads", "question"] as const,
  assignment: (assignmentId: string) =>
    [...questionPostsKeys.all, assignmentId] as const,
};

/**
 * Asks for a question's posts again, as after a new solve, which uncovers
 * their code. Replies and linked posts are cached by thread id alone, so all
 * of those are asked for again.
 */
export function invalidateQuestionPosts(
  queryClient: QueryClient,
  assignmentId: string,
) {
  return Promise.all(
    [
      questionPostsKeys.assignment(assignmentId),
      [...learningInteractionKeys.all, "thread"],
      [...learningInteractionKeys.all, "replies"],
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}
