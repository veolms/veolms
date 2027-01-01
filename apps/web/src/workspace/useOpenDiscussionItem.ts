import type {
  DiscussionsWorkspaceResponse,
  WorkspaceDiscussionItem,
} from "@veolms/contracts";
import {
  skipToken,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { useCallback, useEffect } from "react";

import { learningInteractionKeys } from "../services/learning-interactions";
import type { DiscussionWorkspaceCard } from "./discussions-workspace.adapter";
import { getDiscussionWorkspaceItemKey } from "./DiscussionWorkspacePageFeed";

type OpenDiscussion = InfiniteData<DiscussionsWorkspaceResponse>;

const asFeed = (item: WorkspaceDiscussionItem): OpenDiscussion => ({
  pages: [{ items: [item], courses: [], nextCursor: null }],
  pageParams: [null],
});

/**
 * The item of the discussion open in the panel. It has a feed of its own in
 * the cache, so whatever changes the cached lists (a like, a bookmark, and
 * undoing one that failed) changes it too, also while the list shown does
 * not have it: another page, another search, or a bookmark taken off.
 */
export function useOpenDiscussionItem(
  openCard: DiscussionWorkspaceCard | null,
  /** The list's copy, when the list has it; followed when it is refreshed. */
  listedCard: DiscussionWorkspaceCard | undefined,
) {
  const queryClient = useQueryClient();
  const keep = useCallback(
    (card: DiscussionWorkspaceCard) => {
      queryClient.setQueryData<OpenDiscussion>(
        learningInteractionKeys.openDiscussion(
          getDiscussionWorkspaceItemKey(card),
        ),
        asFeed(card.workspaceItem),
      );
    },
    [queryClient],
  );
  useEffect(() => {
    if (listedCard) keep(listedCard);
  }, [keep, listedCard]);

  const { data } = useQuery<OpenDiscussion>({
    queryKey: learningInteractionKeys.openDiscussion(
      openCard ? getDiscussionWorkspaceItemKey(openCard) : "",
    ),
    // Only ever put there by the list; there is nothing to fetch.
    queryFn: skipToken,
  });
  return {
    item: data?.pages[0]?.items[0] ?? openCard?.workspaceItem ?? null,
    /** Called with the card as it is opened. */
    keep,
  };
}
