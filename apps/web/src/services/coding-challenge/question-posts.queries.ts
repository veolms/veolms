import { useInfiniteQuery } from "@tanstack/react-query";
import {
  projectThreadLocalState,
  toLearningThreadEntity,
} from "../learning-interactions";
import { questionPostsKeys } from "./question-posts.keys";
import { questionPostsService } from "./question-posts.service";

/** The posts about one coding question, newest first. */
export function useQuestionThreads(assignmentId: string) {
  return useInfiniteQuery({
    queryKey: questionPostsKeys.assignment(assignmentId),
    queryFn: async ({ pageParam }) => {
      const page = await questionPostsService.list(assignmentId, pageParam);
      return {
        ...page,
        threads: page.threads.map((thread) =>
          projectThreadLocalState(toLearningThreadEntity(thread)),
        ),
      };
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
  });
}
