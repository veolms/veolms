import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type {
  CreatorHeart,
  DiscussionReactionType,
  DiscussionsWorkspaceResponse,
  LearningRepliesListResponse,
  LearningThread,
  LearningThreadsListResponse,
  LessonDiscussionItem,
  LessonDiscussionsListResponse,
  WorkspaceDiscussionItem,
} from "@veolms/contracts";
import { learningInteractionKeys } from "./learning-interactions.keys";
import {
  getClientEntityId,
  getServerEntityId,
  type LearningNoteCacheItem,
  type LearningNotesCacheResponse,
  type LearningRepliesCacheResponse,
} from "./interaction-entities";
import { isInfiniteCacheData, mapPaginatedCache } from "./paginated-cache";

type ThreadListCache =
  | LearningThreadsListResponse
  | import("@tanstack/react-query").InfiniteData<LearningThreadsListResponse>;
type NoteListCache =
  | LearningNotesCacheResponse
  | import("@tanstack/react-query").InfiniteData<LearningNotesCacheResponse>;
type ReplyListCache =
  | LearningRepliesCacheResponse
  | import("@tanstack/react-query").InfiniteData<LearningRepliesCacheResponse>;
type DiscussionsWorkspaceCache = InfiniteData<DiscussionsWorkspaceResponse>;

type DiscussionWorkspaceSourceType = "thread" | "note";

function matchesDiscussionWorkspaceSource(
  item: WorkspaceDiscussionItem,
  sourceType: DiscussionWorkspaceSourceType,
  sourceId: string,
): boolean {
  if (sourceType === "note") {
    return item.itemType === "note" && item.id === sourceId;
  }

  return (
    (item.itemType === "thread" && item.id === sourceId) ||
    (item.itemType === "reply" && item.parentThreadId === sourceId)
  );
}

interface DiscussionsWorkspaceQueryFilters {
  tab?: string;
  courseId?: string;
  kind?: string;
  search?: string;
  visibility?: string;
}

export interface DiscussionsWorkspaceCacheSnapshot {
  readonly entries: ReadonlyArray<{
    queryKey: readonly unknown[];
    data: DiscussionsWorkspaceCache;
  }>;
}

export interface OptimisticDiscussionsWorkspaceMembership {
  sourceType: DiscussionWorkspaceSourceType;
  sourceId: string;
  sourceItem: WorkspaceDiscussionItem;
  bookmarked?: boolean;
  following?: boolean;
}

function isDiscussionsWorkspaceQuery(queryKey: readonly unknown[]): boolean {
  return (
    queryKey[0] === learningInteractionKeys.all[0] &&
    queryKey[1] === "discussions-workspace"
  );
}

/** The feed of one that the open discussion is kept in, not a list. */
function isOpenDiscussionQuery(queryKey: readonly unknown[]): boolean {
  return isDiscussionsWorkspaceQuery(queryKey) && queryKey[2] === "open";
}

function getWorkspaceQueryFilters(
  queryKey: readonly unknown[],
): DiscussionsWorkspaceQueryFilters {
  return (queryKey[3] as DiscussionsWorkspaceQueryFilters | undefined) ?? {};
}

function matchesWorkspaceFilters(
  item: WorkspaceDiscussionItem,
  filters: DiscussionsWorkspaceQueryFilters,
): boolean {
  if (filters.courseId && item.courseId !== filters.courseId) return false;
  if (filters.kind && filters.kind !== "all") {
    const isQuestionFilter =
      filters.kind === "qna" || filters.kind === "question";
    const matchesKind = isQuestionFilter
      ? item.kind === "question" || item.kind === "qna"
      : item.kind === filters.kind;
    if (!matchesKind) return false;
  }
  if (filters.visibility && item.visibility !== filters.visibility)
    return false;
  if (filters.search) {
    const searchableText = [item.title, item.plainText, item.content]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase();
    if (!searchableText.includes(filters.search.toLocaleLowerCase())) {
      return false;
    }
  }
  return true;
}

function withWorkspaceMembership(
  item: WorkspaceDiscussionItem,
  membership: OptimisticDiscussionsWorkspaceMembership,
): WorkspaceDiscussionItem {
  const isSource = matchesDiscussionWorkspaceSource(
    item,
    membership.sourceType,
    membership.sourceId,
  );
  if (!isSource) return item;

  const nextBookmarked = membership.bookmarked ?? item.isBookmarked;
  const nextFollowing =
    membership.following !== undefined && item.itemType !== "note"
      ? membership.following
      : item.isFollowing;
  if (
    nextBookmarked === item.isBookmarked &&
    nextFollowing === item.isFollowing
  ) {
    return item;
  }
  return {
    ...item,
    isBookmarked: nextBookmarked,
    isFollowing: nextFollowing,
  };
}

function getSourceItemForDestination(
  cacheEntries: readonly { data: DiscussionsWorkspaceCache }[],
  membership: OptimisticDiscussionsWorkspaceMembership,
): WorkspaceDiscussionItem | null {
  if (membership.sourceType === "note") return membership.sourceItem;
  if (membership.sourceItem.itemType === "thread") return membership.sourceItem;

  for (const { data } of cacheEntries) {
    for (const page of data.pages) {
      const rootThread = page.items.find(
        (item) => item.itemType === "thread" && item.id === membership.sourceId,
      );
      if (rootThread) return rootThread;
    }
  }

  return null;
}

function compareThreadActivity(
  left: WorkspaceDiscussionItem,
  right: WorkspaceDiscussionItem,
): number {
  const leftTime = new Date(left.updatedAt).getTime();
  const rightTime = new Date(right.updatedAt).getTime();
  if (leftTime !== rightTime) return rightTime - leftTime;
  return right.id.localeCompare(left.id);
}

function insertIntoSavedWorkspace(
  data: DiscussionsWorkspaceCache,
  item: WorkspaceDiscussionItem,
): DiscussionsWorkspaceCache {
  const firstPage = data.pages[0];
  if (!firstPage) return data;
  const bookmarkedItem = {
    ...item,
    isBookmarked: true,
    bookmarkedAt: new Date().toISOString(),
  };
  return {
    ...data,
    pages: [
      {
        ...firstPage,
        items: [bookmarkedItem, ...firstPage.items],
      },
      ...data.pages.slice(1),
    ],
  };
}

function insertIntoFollowingWorkspace(
  data: DiscussionsWorkspaceCache,
  item: WorkspaceDiscussionItem,
): DiscussionsWorkspaceCache {
  if (data.pages.length === 0) return data;
  const followedItem = { ...item, isFollowing: true };
  let insertionPageIndex = data.pages.length - 1;
  let insertionItemIndex = data.pages[insertionPageIndex]!.items.length;

  for (const [pageIndex, page] of data.pages.entries()) {
    const itemIndex = page.items.findIndex(
      (existing) => compareThreadActivity(followedItem, existing) < 0,
    );
    if (itemIndex >= 0) {
      insertionPageIndex = pageIndex;
      insertionItemIndex = itemIndex;
      break;
    }
  }

  return {
    ...data,
    pages: data.pages.map((page, pageIndex) => ({
      ...page,
      items:
        pageIndex === insertionPageIndex
          ? [
              ...page.items.slice(0, insertionItemIndex),
              followedItem,
              ...page.items.slice(insertionItemIndex),
            ]
          : page.items,
    })),
  };
}

function removeFromWorkspaceMembership(
  data: DiscussionsWorkspaceCache,
  membership: OptimisticDiscussionsWorkspaceMembership,
): DiscussionsWorkspaceCache {
  let removed = false;
  const pages = data.pages.map((page) => {
    const items = page.items.filter((item) => {
      const shouldRemove = matchesDiscussionWorkspaceSource(
        item,
        membership.sourceType,
        membership.sourceId,
      );
      removed ||= shouldRemove;
      return !shouldRemove;
    });
    return items.length === page.items.length ? page : { ...page, items };
  });
  return removed ? { ...data, pages } : data;
}

/**
 * Applies a Workspace membership transition only to existing cached feeds and
 * returns exact pre-transition data for coordinator-aware rollback.
 */
export function optimisticallyUpdateDiscussionsWorkspaceMembership(
  queryClient: QueryClient,
  membership: OptimisticDiscussionsWorkspaceMembership,
): DiscussionsWorkspaceCacheSnapshot {
  const cacheEntries = queryClient
    .getQueryCache()
    .findAll({
      predicate: (query) => isDiscussionsWorkspaceQuery(query.queryKey),
    })
    .flatMap((query) => {
      const data = query.state.data as DiscussionsWorkspaceCache | undefined;
      return data ? [{ queryKey: query.queryKey, data }] : [];
    });
  const destinationItem = getSourceItemForDestination(cacheEntries, membership);
  const snapshots: Array<{
    queryKey: readonly unknown[];
    data: DiscussionsWorkspaceCache;
  }> = [];

  for (const cacheEntry of cacheEntries) {
    const filters = getWorkspaceQueryFilters(cacheEntry.queryKey);
    let membershipChanged = false;
    const pagesWithMembership = cacheEntry.data.pages.map((page) => {
      let pageChanged = false;
      const items = page.items.map((item) => {
        const nextItem = withWorkspaceMembership(item, membership);
        pageChanged ||= nextItem !== item;
        return nextItem;
      });
      membershipChanged ||= pageChanged;
      return pageChanged ? { ...page, items } : page;
    });
    let nextData: DiscussionsWorkspaceCache = membershipChanged
      ? { ...cacheEntry.data, pages: pagesWithMembership }
      : cacheEntry.data;
    const sourcePresent = nextData.pages.some((page) =>
      page.items.some((item) =>
        matchesDiscussionWorkspaceSource(
          item,
          membership.sourceType,
          membership.sourceId,
        ),
      ),
    );

    if (filters.tab === "saved" && membership.bookmarked !== undefined) {
      if (!membership.bookmarked && sourcePresent) {
        nextData = removeFromWorkspaceMembership(nextData, membership);
      } else if (
        membership.bookmarked &&
        !sourcePresent &&
        destinationItem &&
        matchesWorkspaceFilters(destinationItem, filters)
      ) {
        nextData = insertIntoSavedWorkspace(nextData, destinationItem);
      }
    }

    if (filters.tab === "following" && membership.following !== undefined) {
      if (!membership.following && sourcePresent) {
        nextData = removeFromWorkspaceMembership(nextData, membership);
      } else if (
        membership.following &&
        !sourcePresent &&
        destinationItem &&
        membership.sourceType === "thread" &&
        matchesWorkspaceFilters(destinationItem, filters)
      ) {
        nextData = insertIntoFollowingWorkspace(nextData, destinationItem);
      }
    }

    if (nextData !== cacheEntry.data) {
      snapshots.push(cacheEntry);
      queryClient.setQueryData(cacheEntry.queryKey, nextData);
    }
  }

  return { entries: snapshots };
}

/**
 * Changes one item, found by its type and id, in every cached Discussions
 * feed. Returns the data as it was, for putting it back if the change fails.
 */
export function updateDiscussionsWorkspaceItem(
  queryClient: QueryClient,
  target: { itemType: WorkspaceDiscussionItem["itemType"]; id: string },
  update: (item: WorkspaceDiscussionItem) => WorkspaceDiscussionItem,
): DiscussionsWorkspaceCacheSnapshot {
  const snapshots: Array<DiscussionsWorkspaceCacheSnapshot["entries"][number]> =
    [];

  for (const query of queryClient.getQueryCache().findAll({
    predicate: (candidate) => isDiscussionsWorkspaceQuery(candidate.queryKey),
  })) {
    const data = query.state.data as DiscussionsWorkspaceCache | undefined;
    if (!data) continue;
    let changed = false;
    const pages = data.pages.map((page) => {
      let pageChanged = false;
      const items = page.items.map((item) => {
        if (item.itemType !== target.itemType || item.id !== target.id) {
          return item;
        }
        pageChanged = true;
        return update(item);
      });
      changed ||= pageChanged;
      return pageChanged ? { ...page, items } : page;
    });
    if (!changed) continue;
    snapshots.push({ queryKey: query.queryKey, data });
    queryClient.setQueryData(query.queryKey, { ...data, pages });
  }

  return { entries: snapshots };
}

/**
 * Takes a deleted item out of every cached Discussions list: a thread with
 * its replies, a single reply, or a note. The panel keeps the one it has open
 * until it is closed (a hidden post can be shown again from there). Returns
 * the data as it was, for putting it back if the delete fails.
 */
export function removeFromDiscussionsWorkspaceCache(
  queryClient: QueryClient,
  target: { itemType: WorkspaceDiscussionItem["itemType"]; id: string },
): DiscussionsWorkspaceCacheSnapshot {
  const isTarget = (item: WorkspaceDiscussionItem) =>
    target.itemType === "thread"
      ? matchesDiscussionWorkspaceSource(item, "thread", target.id)
      : item.itemType === target.itemType && item.id === target.id;
  const snapshots: Array<DiscussionsWorkspaceCacheSnapshot["entries"][number]> =
    [];

  for (const query of queryClient.getQueryCache().findAll({
    predicate: (candidate) => isDiscussionsWorkspaceQuery(candidate.queryKey),
  })) {
    const data = query.state.data as DiscussionsWorkspaceCache | undefined;
    if (!data) continue;
    if (isOpenDiscussionQuery(query.queryKey)) continue;
    let removed = false;
    const pages = data.pages.map((page) => {
      const items = page.items.filter((item) => !isTarget(item));
      if (items.length === page.items.length) return page;
      removed = true;
      return { ...page, items };
    });
    if (!removed) continue;
    snapshots.push({ queryKey: query.queryKey, data });
    queryClient.setQueryData(query.queryKey, { ...data, pages });
  }

  return { entries: snapshots };
}

export function restoreDiscussionsWorkspaceCacheSnapshot(
  queryClient: QueryClient,
  snapshot: DiscussionsWorkspaceCacheSnapshot,
): void {
  for (const entry of snapshot.entries) {
    queryClient.setQueryData(entry.queryKey, entry.data);
  }
}

/** Fetches the Discussions page's lists again (a post shown again). */
export function refetchDiscussionsWorkspace(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({
    predicate: (query) => isDiscussionsWorkspaceQuery(query.queryKey),
  });
}

function updateDiscussionsWorkspaceSource(
  queryClient: QueryClient,
  sourceType: DiscussionWorkspaceSourceType,
  sourceId: string,
  update: (item: WorkspaceDiscussionItem) => WorkspaceDiscussionItem,
): void {
  for (const query of queryClient.getQueryCache().findAll({
    predicate: (entry) => isDiscussionsWorkspaceQuery(entry.queryKey),
  })) {
    const old = query.state.data as DiscussionsWorkspaceCache | undefined;
    if (!old) continue;
    let changed = false;
    const pages = old.pages.map((page) => {
      let pageChanged = false;
      const items = page.items.map((item) => {
        if (!matchesDiscussionWorkspaceSource(item, sourceType, sourceId)) {
          return item;
        }
        const nextItem = update(item);
        changed ||= nextItem !== item;
        pageChanged ||= nextItem !== item;
        return nextItem;
      });
      return pageChanged ? { ...page, items } : page;
    });
    if (changed) queryClient.setQueryData(query.queryKey, { ...old, pages });
  }
}

function setThreadQueriesData(
  queryClient: QueryClient,
  filters: { queryKey: readonly unknown[] },
  updater: (
    old: LearningThreadsListResponse | undefined,
  ) => LearningThreadsListResponse | undefined,
): void {
  queryClient.setQueriesData<ThreadListCache>(filters, (old) =>
    old === undefined
      ? old
      : mapPaginatedCache<LearningThreadsListResponse>(
          old,
          (page) => updater(page) ?? page,
        ),
  );
}

function setNoteQueriesData(
  queryClient: QueryClient,
  filters: { queryKey: readonly unknown[] },
  updater: (
    old: LearningNotesCacheResponse | undefined,
  ) => LearningNotesCacheResponse | undefined,
): void {
  queryClient.setQueriesData<NoteListCache>(filters, (old) =>
    old === undefined
      ? old
      : mapPaginatedCache<LearningNotesCacheResponse>(
          old,
          (page) => updater(page) ?? page,
        ),
  );
}

export function normalizeEntityId(id: string | number | undefined): string {
  if (id === undefined || id === null) return "";
  return String(id).replace(/^(thread|note|reply):/, "");
}

function matchesThreadIdentity(
  thread: { id: string; clientId?: string; serverId?: string },
  identity: string,
): boolean {
  const normTarget = normalizeEntityId(identity);
  return (
    thread.id === identity ||
    normalizeEntityId(thread.id) === normTarget ||
    getClientEntityId(thread) === identity ||
    normalizeEntityId(getClientEntityId(thread)) === normTarget ||
    getServerEntityId(thread) === identity ||
    normalizeEntityId(getServerEntityId(thread)) === normTarget
  );
}

/**
 * Transition-aware counter updater.
 * Only increments if false -> true, only decrements if true -> false.
 * Clamps at >= 0.
 */
export function calculateNextLikesCount(
  currentCount: number,
  previousLiked: boolean | undefined,
  nextLiked: boolean,
): number {
  const wasLiked = Boolean(previousLiked);
  if (wasLiked === nextLiked) {
    return Math.max(0, currentCount);
  }
  return Math.max(0, currentCount + (nextLiked ? 1 : -1));
}

/**
 * Reconciles the top reactions array when a viewer reacts, changes reaction, or unreacts.
 * Removes stale reactions when no participants remain, and keeps at most 3 top reactions.
 */
export function reconcileTopReactions(
  currentTop: readonly DiscussionReactionType[] | undefined,
  prevReaction: DiscussionReactionType | null,
  nextReaction: DiscussionReactionType | null,
  nextLikesCount: number,
): DiscussionReactionType[] {
  if (nextLikesCount <= 0) {
    return [];
  }
  let list = currentTop ? [...currentTop] : [];

  if (prevReaction && prevReaction !== nextReaction) {
    if (nextLikesCount <= (nextReaction ? 1 : 0)) {
      list = list.filter((r) => r !== prevReaction);
    }
  }

  if (nextReaction) {
    list = [nextReaction, ...list.filter((r) => r !== nextReaction)].slice(
      0,
      3,
    );
  } else if (prevReaction && list.length === 1 && list[0] === prevReaction) {
    list = [];
  }

  return list;
}

/**
 * Directly updates thread like status across all matching cache keys:
 * 1. Specific or all lessonThreads queries
 * 2. Thread details query
 * 3. Hub threads queries
 */
export function updateThreadLikeInCache(
  queryClient: QueryClient,
  threadId: string,
  desiredLiked: boolean,
  lessonContext?: { courseId: string; lessonId: string },
  reaction?: DiscussionReactionType,
): void {
  // 1. Update lesson threads lists
  setThreadQueriesData(
    queryClient,
    {
      queryKey: lessonContext
        ? [
            ...learningInteractionKeys.all,
            "lesson-threads",
            lessonContext.courseId,
            lessonContext.lessonId,
          ]
        : [...learningInteractionKeys.all, "lesson-threads"],
    },
    (old) => {
      if (!old?.threads) return old;
      let hasChange = false;
      const nextThreads = old.threads.map((thread) => {
        if (!matchesThreadIdentity(thread, threadId)) return thread;
        const currentLiked = Boolean(thread.isLiked);
        if (
          currentLiked === desiredLiked &&
          (!reaction || thread.userReaction === reaction)
        )
          return thread;
        hasChange = true;
        const prevReaction =
          thread.userReaction ?? (currentLiked ? "like" : null);
        const nextReaction = desiredLiked
          ? (reaction ?? thread.userReaction ?? "like")
          : null;
        const nextLikesCount = calculateNextLikesCount(
          thread.likesCount ?? 0,
          thread.isLiked,
          desiredLiked,
        );
        const nextTop = reconcileTopReactions(
          thread.topReactions,
          prevReaction,
          nextReaction,
          nextLikesCount,
        );
        return {
          ...thread,
          isLiked: desiredLiked,
          userReaction: nextReaction,
          topReactions: nextTop,
          likesCount: nextLikesCount,
        };
      });
      return hasChange ? { ...old, threads: nextThreads } : old;
    },
  );

  // 2. Update single thread details query
  const rawThreadId = normalizeEntityId(threadId);
  for (const tid of new Set([threadId, rawThreadId])) {
    queryClient.setQueryData<LearningThread>(
      learningInteractionKeys.threadDetails(tid),
      (old) => {
        if (!old) return old;
        const currentLiked = Boolean(old.isLiked);
        if (
          currentLiked === desiredLiked &&
          (!reaction || old.userReaction === reaction)
        )
          return old;
        const prevReaction = old.userReaction ?? (currentLiked ? "like" : null);
        const nextReaction = desiredLiked
          ? (reaction ?? old.userReaction ?? "like")
          : null;
        const nextLikesCount = calculateNextLikesCount(
          old.likesCount ?? 0,
          old.isLiked,
          desiredLiked,
        );
        const nextTop = reconcileTopReactions(
          old.topReactions,
          prevReaction,
          nextReaction,
          nextLikesCount,
        );
        return {
          ...old,
          isLiked: desiredLiked,
          userReaction: nextReaction,
          topReactions: nextTop,
          likesCount: nextLikesCount,
        };
      },
    );
  }

  // 3. Update hub threads list if present
  setThreadQueriesData(
    queryClient,
    { queryKey: [...learningInteractionKeys.all, "hub-threads"] },
    (old) => {
      if (!old?.threads) return old;
      let hasChange = false;
      const nextThreads = old.threads.map((thread) => {
        if (!matchesThreadIdentity(thread, threadId)) return thread;
        const currentLiked = Boolean(thread.isLiked);
        if (
          currentLiked === desiredLiked &&
          (!reaction || thread.userReaction === reaction)
        )
          return thread;
        hasChange = true;
        const prevReaction =
          thread.userReaction ?? (currentLiked ? "like" : null);
        const nextReaction = desiredLiked
          ? (reaction ?? thread.userReaction ?? "like")
          : null;
        const nextLikesCount = calculateNextLikesCount(
          thread.likesCount ?? 0,
          thread.isLiked,
          desiredLiked,
        );
        const nextTop = reconcileTopReactions(
          thread.topReactions,
          prevReaction,
          nextReaction,
          nextLikesCount,
        );
        return {
          ...thread,
          isLiked: desiredLiked,
          userReaction: nextReaction,
          topReactions: nextTop,
          likesCount: nextLikesCount,
        };
      });
      return hasChange ? { ...old, threads: nextThreads } : old;
    },
  );

  // 4. Update unified lesson discussions feed
  queryClient.setQueriesData<InfiniteData<LessonDiscussionsListResponse>>(
    {
      queryKey: lessonContext
        ? learningInteractionKeys.lessonDiscussionsRoot(
            lessonContext.courseId,
            lessonContext.lessonId,
          )
        : learningInteractionKeys.lessonDiscussionsRoot(),
    },
    (old) => {
      if (!old?.pages) return old;
      let changed = false;
      const pages = old.pages.map((page) => {
        let pageChanged = false;
        const items = page.items.map((item) => {
          if (
            item.sourceType !== "thread" ||
            !matchesThreadIdentity(item.thread, threadId)
          ) {
            return item;
          }
          const thread = item.thread;
          const currentLiked = Boolean(thread.isLiked);
          if (
            currentLiked === desiredLiked &&
            (!reaction || thread.userReaction === reaction)
          ) {
            return item;
          }
          pageChanged = true;
          const prevReaction =
            thread.userReaction ?? (currentLiked ? "like" : null);
          const nextReaction = desiredLiked
            ? (reaction ?? thread.userReaction ?? "like")
            : null;
          const nextLikesCount = calculateNextLikesCount(
            thread.likesCount ?? 0,
            thread.isLiked,
            desiredLiked,
          );
          const nextTop = reconcileTopReactions(
            thread.topReactions,
            prevReaction,
            nextReaction,
            nextLikesCount,
          );
          return {
            ...item,
            thread: {
              ...thread,
              isLiked: desiredLiked,
              userReaction: nextReaction,
              topReactions: nextTop,
              likesCount: nextLikesCount,
            },
          };
        });
        changed ||= pageChanged;
        return pageChanged ? { ...page, items } : page;
      });
      return changed ? { ...old, pages } : old;
    },
  );
}

/**
 * Directly updates reply like status in the thread's replies cache.
 */
export function updateReplyLikeInCache(
  queryClient: QueryClient,
  threadId: string,
  replyId: string,
  desiredLiked: boolean,
  reaction?: DiscussionReactionType,
): void {
  const normReplyId = normalizeEntityId(replyId);
  const rawThreadId = normalizeEntityId(threadId);
  for (const tid of new Set([threadId, rawThreadId])) {
    queryClient.setQueriesData<ReplyListCache>(
      { queryKey: learningInteractionKeys.threadRepliesRoot(tid) },
      (old) => {
        const updatePage = (page: LearningRepliesCacheResponse) => {
          let hasChange = false;
          const nextReplies = page.replies.map((reply) => {
            const cId = getClientEntityId(reply);
            const sId = getServerEntityId(reply);
            const rId = String(reply.id);
            if (
              cId !== replyId &&
              sId !== replyId &&
              rId !== replyId &&
              normalizeEntityId(cId) !== normReplyId &&
              normalizeEntityId(sId) !== normReplyId &&
              normalizeEntityId(rId) !== normReplyId
            )
              return reply;
            const currentLiked = Boolean(reply.isLiked);
            if (
              currentLiked === desiredLiked &&
              (!reaction || reply.userReaction === reaction)
            )
              return reply;
            hasChange = true;
            const prevReaction =
              reply.userReaction ?? (currentLiked ? "like" : null);
            const nextReaction = desiredLiked
              ? (reaction ?? reply.userReaction ?? "like")
              : null;
            const nextLikesCount = calculateNextLikesCount(
              reply.likesCount ?? 0,
              reply.isLiked,
              desiredLiked,
            );
            const nextTop = reconcileTopReactions(
              reply.topReactions,
              prevReaction,
              nextReaction,
              nextLikesCount,
            );
            return {
              ...reply,
              isLiked: desiredLiked,
              userReaction: nextReaction,
              topReactions: nextTop,
              likesCount: nextLikesCount,
            };
          });
          return hasChange ? { ...page, replies: nextReplies } : page;
        };
        return isInfiniteCacheData<LearningRepliesCacheResponse>(old)
          ? (mapPaginatedCache<LearningRepliesCacheResponse>(old, updatePage) ??
              old)
          : old
            ? updatePage(old)
            : old;
      },
    );
  }
}

/** Puts the creator's heart on a reply (or takes it off) in its thread's cache. */
export function updateReplyHeartInCache(
  queryClient: QueryClient,
  threadId: string,
  replyId: string,
  creatorHeart: CreatorHeart | null,
): void {
  queryClient.setQueriesData<ReplyListCache>(
    { queryKey: learningInteractionKeys.threadRepliesRoot(threadId) },
    (old) => {
      const updatePage = (page: LearningRepliesCacheResponse) => {
        let hasChange = false;
        const nextReplies = page.replies.map((reply) => {
          if (
            getClientEntityId(reply) !== replyId &&
            getServerEntityId(reply) !== replyId
          )
            return reply;
          hasChange = true;
          return { ...reply, creatorHeart };
        });
        return hasChange ? { ...page, replies: nextReplies } : page;
      };
      return isInfiniteCacheData<LearningRepliesCacheResponse>(old)
        ? (mapPaginatedCache<LearningRepliesCacheResponse>(old, updatePage) ??
            old)
        : old
          ? updatePage(old)
          : old;
    },
  );
}

/**
 * Directly updates note like status in notes queries and note details query.
 */
export function updateNoteLikeInCache(
  queryClient: QueryClient,
  noteId: string,
  desiredLiked: boolean,
  serverId?: string,
  reaction?: DiscussionReactionType,
  lessonContext?: { courseId: string; lessonId: string },
): void {
  const normNoteId = normalizeEntityId(noteId);
  const normServerId = normalizeEntityId(serverId);

  // 1. Update notes list queries
  setNoteQueriesData(
    queryClient,
    { queryKey: learningInteractionKeys.notesRoot() },
    (old) => {
      if (!old?.notes) return old;
      let hasChange = false;
      const nextNotes = old.notes.map((note) => {
        const nId = normalizeEntityId(note.id);
        const cId = normalizeEntityId(getClientEntityId(note));
        const sId = normalizeEntityId(getServerEntityId(note));
        const isMatch =
          note.id === noteId ||
          nId === normNoteId ||
          getClientEntityId(note) === noteId ||
          cId === normNoteId ||
          getServerEntityId(note) === noteId ||
          sId === normNoteId ||
          (normServerId &&
            (nId === normServerId ||
              cId === normServerId ||
              sId === normServerId));
        if (!isMatch) {
          return note;
        }
        const currentLiked = Boolean(note.isLiked);
        if (
          currentLiked === desiredLiked &&
          (!reaction || note.userReaction === reaction)
        ) {
          return note;
        }
        hasChange = true;
        const prevReaction =
          note.userReaction ?? (currentLiked ? "like" : null);
        const nextReaction = desiredLiked
          ? (reaction ?? note.userReaction ?? "like")
          : null;
        const nextLikesCount = calculateNextLikesCount(
          note.likesCount ?? 0,
          note.isLiked,
          desiredLiked,
        );
        const nextTop = reconcileTopReactions(
          note.topReactions,
          prevReaction,
          nextReaction,
          nextLikesCount,
        );
        return {
          ...note,
          isLiked: desiredLiked,
          userReaction: nextReaction,
          topReactions: nextTop,
          likesCount: nextLikesCount,
        };
      });
      return hasChange ? { ...old, notes: nextNotes } : old;
    },
  );

  // 2. Update note details query if cached
  for (const detailId of new Set(
    [noteId, serverId, normNoteId, normServerId].filter(Boolean),
  )) {
    queryClient.setQueryData(
      learningInteractionKeys.noteDetails(detailId!),
      (old: LearningNoteCacheItem | undefined) => {
        if (!old) return old;
        const nId = normalizeEntityId(old.id);
        const cId = normalizeEntityId(getClientEntityId(old));
        const sId = normalizeEntityId(getServerEntityId(old));
        const isMatch =
          old.id === noteId ||
          nId === normNoteId ||
          getClientEntityId(old) === noteId ||
          cId === normNoteId ||
          getServerEntityId(old) === noteId ||
          sId === normNoteId ||
          (normServerId &&
            (nId === normServerId ||
              cId === normServerId ||
              sId === normServerId));
        if (!isMatch) {
          return old;
        }
        const currentLiked = Boolean(old.isLiked);
        if (
          currentLiked === desiredLiked &&
          (!reaction || old.userReaction === reaction)
        ) {
          return old;
        }
        const prevReaction = old.userReaction ?? (currentLiked ? "like" : null);
        const nextReaction = desiredLiked
          ? (reaction ?? old.userReaction ?? "like")
          : null;
        const nextLikesCount = calculateNextLikesCount(
          old.likesCount ?? 0,
          old.isLiked,
          desiredLiked,
        );
        const nextTop = reconcileTopReactions(
          old.topReactions,
          prevReaction,
          nextReaction,
          nextLikesCount,
        );
        return {
          ...old,
          isLiked: desiredLiked,
          userReaction: nextReaction,
          topReactions: nextTop,
          likesCount: nextLikesCount,
        };
      },
    );
  }

  // 3. Update unified lesson discussions feed
  queryClient.setQueriesData<InfiniteData<LessonDiscussionsListResponse>>(
    {
      queryKey: lessonContext
        ? learningInteractionKeys.lessonDiscussionsRoot(
            lessonContext.courseId,
            lessonContext.lessonId,
          )
        : learningInteractionKeys.lessonDiscussionsRoot(),
    },
    (old) => {
      if (!old?.pages) return old;
      let changed = false;
      const pages = old.pages.map((page) => {
        let pageChanged = false;
        const items = page.items.map((item) => {
          if (item.sourceType !== "note") return item;
          const note = item.note;
          const nId = normalizeEntityId(note.id);
          const cId = normalizeEntityId(getClientEntityId(note));
          const sId = normalizeEntityId(getServerEntityId(note));
          const isMatch =
            note.id === noteId ||
            nId === normNoteId ||
            getClientEntityId(note) === noteId ||
            cId === normNoteId ||
            getServerEntityId(note) === noteId ||
            sId === normNoteId ||
            (normServerId &&
              (nId === normServerId ||
                cId === normServerId ||
                sId === normServerId));
          if (!isMatch) return item;
          const currentLiked = Boolean(note.isLiked);
          if (
            currentLiked === desiredLiked &&
            (!reaction || note.userReaction === reaction)
          ) {
            return item;
          }
          pageChanged = true;
          const prevReaction =
            note.userReaction ?? (currentLiked ? "like" : null);
          const nextReaction = desiredLiked
            ? (reaction ?? note.userReaction ?? "like")
            : null;
          const nextLikesCount = calculateNextLikesCount(
            note.likesCount ?? 0,
            note.isLiked,
            desiredLiked,
          );
          const nextTop = reconcileTopReactions(
            note.topReactions,
            prevReaction,
            nextReaction,
            nextLikesCount,
          );
          return {
            ...item,
            note: {
              ...note,
              isLiked: desiredLiked,
              userReaction: nextReaction,
              topReactions: nextTop,
              likesCount: nextLikesCount,
            },
          };
        });
        changed ||= pageChanged;
        return pageChanged ? { ...page, items } : page;
      });
      return changed ? { ...old, pages } : old;
    },
  );
}

/**
 * Directly updates note bookmark status in notes queries and note details query.
 */
export function updateNoteBookmarkInCache(
  queryClient: QueryClient,
  noteId: string,
  desiredBookmarked: boolean,
  serverId?: string,
): void {
  // 1. Update notes list queries
  setNoteQueriesData(
    queryClient,
    { queryKey: learningInteractionKeys.notesRoot() },
    (old) => {
      if (!old?.notes) return old;
      let hasChange = false;
      const nextNotes = old.notes.map((note) => {
        if (
          note.id !== noteId &&
          getClientEntityId(note) !== noteId &&
          getServerEntityId(note) !== noteId
        ) {
          return note;
        }
        const currentBookmarked = Boolean(note.isBookmarked);
        if (currentBookmarked === desiredBookmarked) return note;
        hasChange = true;
        return {
          ...note,
          isBookmarked: desiredBookmarked,
        };
      });
      return hasChange ? { ...old, notes: nextNotes } : old;
    },
  );

  // 2. Update note details query if cached
  for (const detailId of new Set([noteId, serverId].filter(Boolean))) {
    queryClient.setQueryData(
      learningInteractionKeys.noteDetails(detailId!),
      (old: LearningNoteCacheItem | undefined) => {
        if (!old) return old;
        if (
          old.id !== noteId &&
          old.id !== serverId &&
          getClientEntityId(old) !== noteId &&
          getClientEntityId(old) !== serverId &&
          getServerEntityId(old) !== noteId &&
          getServerEntityId(old) !== serverId
        ) {
          return old;
        }
        const currentBookmarked = Boolean(old.isBookmarked);
        if (currentBookmarked === desiredBookmarked) return old;
        return {
          ...old,
          isBookmarked: desiredBookmarked,
        };
      },
    );
  }

  updateDiscussionsWorkspaceSource(queryClient, "note", noteId, (item) =>
    Boolean(item.isBookmarked) === desiredBookmarked
      ? item
      : { ...item, isBookmarked: desiredBookmarked },
  );
}

/**
 * Directly updates thread bookmark status across all matching cache keys:
 * 1. Specific or all lessonThreads queries
 * 2. Thread details query
 * 3. Hub threads queries if present
 */
export function updateThreadBookmarkInCache(
  queryClient: QueryClient,
  threadId: string,
  desiredBookmarked: boolean,
  lessonContext?: { courseId: string; lessonId: string },
): void {
  // 1. Update lesson threads lists
  setThreadQueriesData(
    queryClient,
    {
      queryKey: lessonContext
        ? [
            ...learningInteractionKeys.all,
            "lesson-threads",
            lessonContext.courseId,
            lessonContext.lessonId,
          ]
        : [...learningInteractionKeys.all, "lesson-threads"],
    },
    (old) => {
      if (!old?.threads) return old;
      let hasChange = false;
      const nextThreads = old.threads.map((thread) => {
        if (!matchesThreadIdentity(thread, threadId)) return thread;
        if (Boolean(thread.isBookmarked) === desiredBookmarked) return thread;
        hasChange = true;
        return {
          ...thread,
          isBookmarked: desiredBookmarked,
        };
      });
      return hasChange ? { ...old, threads: nextThreads } : old;
    },
  );

  // 2. Update single thread details query
  queryClient.setQueryData<LearningThread>(
    learningInteractionKeys.threadDetails(threadId),
    (old) => {
      if (!old) return old;
      if (Boolean(old.isBookmarked) === desiredBookmarked) return old;
      return {
        ...old,
        isBookmarked: desiredBookmarked,
      };
    },
  );

  // 3. Update hub threads list if present in cache
  setThreadQueriesData(
    queryClient,
    { queryKey: [...learningInteractionKeys.all, "hub-threads"] },
    (old) => {
      if (!old?.threads) return old;
      let hasChange = false;
      const nextThreads = old.threads.map((thread) => {
        if (!matchesThreadIdentity(thread, threadId)) return thread;
        if (Boolean(thread.isBookmarked) === desiredBookmarked) return thread;
        hasChange = true;
        return {
          ...thread,
          isBookmarked: desiredBookmarked,
        };
      });
      return hasChange ? { ...old, threads: nextThreads } : old;
    },
  );

  updateDiscussionsWorkspaceSource(queryClient, "thread", threadId, (item) =>
    Boolean(item.isBookmarked) === desiredBookmarked
      ? item
      : { ...item, isBookmarked: desiredBookmarked },
  );
}

/**
 * Directly updates thread follow status across all matching cache keys:
 * 1. Specific or all lessonThreads queries
 * 2. Thread details query
 * 3. Hub threads queries if present
 */
export function updateThreadFollowInCache(
  queryClient: QueryClient,
  threadId: string,
  desiredFollowed: boolean,
  lessonContext?: { courseId: string; lessonId: string },
): void {
  // 1. Update lesson threads lists
  setThreadQueriesData(
    queryClient,
    {
      queryKey: lessonContext
        ? [
            ...learningInteractionKeys.all,
            "lesson-threads",
            lessonContext.courseId,
            lessonContext.lessonId,
          ]
        : [...learningInteractionKeys.all, "lesson-threads"],
    },
    (old) => {
      if (!old?.threads) return old;
      let hasChange = false;
      const nextThreads = old.threads.map((thread) => {
        if (!matchesThreadIdentity(thread, threadId)) return thread;
        if (Boolean(thread.isFollowing) === desiredFollowed) return thread;
        hasChange = true;
        return {
          ...thread,
          isFollowing: desiredFollowed,
        };
      });
      return hasChange ? { ...old, threads: nextThreads } : old;
    },
  );

  // 2. Update single thread details query
  queryClient.setQueryData<LearningThread>(
    learningInteractionKeys.threadDetails(threadId),
    (old) => {
      if (!old) return old;
      if (Boolean(old.isFollowing) === desiredFollowed) return old;
      return {
        ...old,
        isFollowing: desiredFollowed,
      };
    },
  );

  // 3. Update hub threads list if present in cache
  setThreadQueriesData(
    queryClient,
    { queryKey: [...learningInteractionKeys.all, "hub-threads"] },
    (old) => {
      if (!old?.threads) return old;
      let hasChange = false;
      const nextThreads = old.threads.map((thread) => {
        if (!matchesThreadIdentity(thread, threadId)) return thread;
        if (Boolean(thread.isFollowing) === desiredFollowed) return thread;
        hasChange = true;
        return {
          ...thread,
          isFollowing: desiredFollowed,
        };
      });
      return hasChange ? { ...old, threads: nextThreads } : old;
    },
  );

  updateDiscussionsWorkspaceSource(queryClient, "thread", threadId, (item) =>
    Boolean(item.isFollowing) === desiredFollowed
      ? item
      : { ...item, isFollowing: desiredFollowed },
  );
}

/**
 * Directly updates thread lock status across all matching cache keys:
 * 1. Specific or all lessonThreads queries
 * 2. Thread details query
 * 3. Hub threads queries if present
 */
export function updateThreadLockInCache(
  queryClient: QueryClient,
  threadId: string,
  desiredLocked: boolean,
  lessonContext?: { courseId: string; lessonId: string },
): void {
  // 1. Update lesson threads lists
  setThreadQueriesData(
    queryClient,
    {
      queryKey: lessonContext
        ? [
            ...learningInteractionKeys.all,
            "lesson-threads",
            lessonContext.courseId,
            lessonContext.lessonId,
          ]
        : [...learningInteractionKeys.all, "lesson-threads"],
    },
    (old) => {
      if (!old?.threads) return old;
      let hasChange = false;
      const nextThreads = old.threads.map((thread) => {
        if (!matchesThreadIdentity(thread, threadId)) return thread;
        if (Boolean(thread.isLocked) === desiredLocked) return thread;
        hasChange = true;
        return {
          ...thread,
          isLocked: desiredLocked,
        };
      });
      return hasChange ? { ...old, threads: nextThreads } : old;
    },
  );

  // 2. Update single thread details query
  queryClient.setQueryData<LearningThread>(
    learningInteractionKeys.threadDetails(threadId),
    (old) => {
      if (!old) return old;
      if (Boolean(old.isLocked) === desiredLocked) return old;
      return {
        ...old,
        isLocked: desiredLocked,
      };
    },
  );

  // 3. Update hub threads list if present in cache
  setThreadQueriesData(
    queryClient,
    { queryKey: [...learningInteractionKeys.all, "hub-threads"] },
    (old) => {
      if (!old?.threads) return old;
      let hasChange = false;
      const nextThreads = old.threads.map((thread) => {
        if (!matchesThreadIdentity(thread, threadId)) return thread;
        if (Boolean(thread.isLocked) === desiredLocked) return thread;
        hasChange = true;
        return {
          ...thread,
          isLocked: desiredLocked,
        };
      });
      return hasChange ? { ...old, threads: nextThreads } : old;
    },
  );
}

/**
 * Directly updates accepted answer status across replies and thread caches.
 * Mutual exclusivity guarantee: only the selected reply will have isAccepted: true.
 * All other replies will have isAccepted: false.
 */
export function updateAcceptedAnswerInCache(
  queryClient: QueryClient,
  threadId: string,
  desiredAcceptedReplyId: string | null,
  lessonContext?: { courseId: string; lessonId: string },
): void {
  // 1. Update thread replies cache
  queryClient.setQueriesData<LearningRepliesListResponse>(
    { queryKey: learningInteractionKeys.threadRepliesRoot(threadId) },
    (old) => {
      if (!old?.replies) return old;
      let hasChange = false;
      const nextReplies = old.replies.map((reply) => {
        const nextIsAccepted =
          desiredAcceptedReplyId !== null &&
          (String(reply.id) === desiredAcceptedReplyId ||
            getClientEntityId(reply) === desiredAcceptedReplyId ||
            getServerEntityId(reply) === desiredAcceptedReplyId);
        if (Boolean(reply.isAccepted) === nextIsAccepted) return reply;
        hasChange = true;
        return {
          ...reply,
          isAccepted: nextIsAccepted,
        };
      });
      return hasChange ? { ...old, replies: nextReplies } : old;
    },
  );

  // 2. Update thread details query
  queryClient.setQueryData<LearningThread>(
    learningInteractionKeys.threadDetails(threadId),
    (old) => {
      if (!old) return old;
      if (old.acceptedAnswerId === desiredAcceptedReplyId) {
        return old;
      }
      return {
        ...old,
        acceptedAnswerId: desiredAcceptedReplyId,
      };
    },
  );

  // 3. Update lesson threads lists
  setThreadQueriesData(
    queryClient,
    {
      queryKey: lessonContext
        ? [
            ...learningInteractionKeys.all,
            "lesson-threads",
            lessonContext.courseId,
            lessonContext.lessonId,
          ]
        : [...learningInteractionKeys.all, "lesson-threads"],
    },
    (old) => {
      if (!old?.threads) return old;
      let hasChange = false;
      const nextThreads = old.threads.map((thread) => {
        if (!matchesThreadIdentity(thread, threadId)) return thread;
        if (thread.acceptedAnswerId === desiredAcceptedReplyId) {
          return thread;
        }
        hasChange = true;
        return {
          ...thread,
          acceptedAnswerId: desiredAcceptedReplyId,
        };
      });
      return hasChange ? { ...old, threads: nextThreads } : old;
    },
  );

  // 4. Update hub threads list if present in cache
  setThreadQueriesData(
    queryClient,
    { queryKey: [...learningInteractionKeys.all, "hub-threads"] },
    (old) => {
      if (!old?.threads) return old;
      let hasChange = false;
      const nextThreads = old.threads.map((thread) => {
        if (!matchesThreadIdentity(thread, threadId)) return thread;
        if (thread.acceptedAnswerId === desiredAcceptedReplyId) {
          return thread;
        }
        hasChange = true;
        return {
          ...thread,
          acceptedAnswerId: desiredAcceptedReplyId,
        };
      });
      return hasChange ? { ...old, threads: nextThreads } : old;
    },
  );
}
