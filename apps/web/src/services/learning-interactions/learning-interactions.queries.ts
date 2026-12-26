import type { OfflineDataProvider } from "@veolms/web-core";
import {
  OFFLINE_FALLBACK_META,
  OFFLINE_FALLBACK_QUERY,
  withOfflineFallback,
} from "../../lib/offline-data";
import {
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  DiscussionReactionType,
  EngagementTargetType,
  LearningNotesListResponse,
  LearningRepliesListResponse,
  ListLearningNotesQuery,
  ListLearningRepliesQuery,
  ListLearningThreadsQuery,
  DiscussionsWorkspaceResponse,
  LearningThreadsListResponse,
  LessonDiscussionsListResponse,
  LessonDiscussionCountsResponse,
  ListLessonDiscussionsQuery,
  PublicPopularDiscussionsResponse,
  ReactionsListResponse,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { afterLessonSwitch } from "../../lib/scheduleWarmUp";
import { learningInteractionKeys } from "./learning-interactions.keys";
import { learningInteractionsService } from "./learning-interactions.service";
import { interactionCreationCoordinator } from "./interaction-creation-coordinator";
import { desiredStateCoordinator } from "./desired-state-coordinator";
import { calculateNextLikesCount } from "./cache-updaters";
import { applyOptimisticEditFields } from "./edit-cache-updaters";
import {
  optimisticEditCoordinator,
  type OptimisticEditFields,
} from "./optimistic-edit-coordinator";
import {
  optimisticDeletionCoordinator,
  useOptimisticDeletionRevision,
} from "./optimistic-deletion-coordinator";
import {
  toLearningThreadEntity,
  getClientEntityId,
  isClientEntityId,
  getServerEntityId,
  type LearningReplyCacheItem,
  type LearningNoteCacheItem,
  type LearningNotesCacheResponse,
  type LearningRepliesCacheResponse,
  type LearningThreadCacheResponse,
  type LearningThreadEntity,
} from "./interaction-entities";
import type {
  NoteCreationRecord,
  ReplyCreationRecord,
  ThreadCreationRecord,
} from "./interaction-creation-coordinator";
import { isInfiniteCacheData } from "./paginated-cache";
import type { InfiniteData } from "@tanstack/react-query";
import { flattenReplyPages, getReplyTotalCount } from "./reply-pagination";
import { readAccountCopy } from "../accountSessionCopies";

export { flattenReplyPages, getReplyTotalCount } from "./reply-pagination";

type LessonThreadsQuery = Partial<Omit<ListLearningThreadsQuery, "cursor">>;
type LessonDiscussionsQuery = Partial<
  Omit<ListLessonDiscussionsQuery, "cursor">
>;
type DiscussionsWorkspaceQuery = Partial<
  Omit<ListLearningThreadsQuery, "cursor">
>;
type UserNotesQuery = Partial<Omit<ListLearningNotesQuery, "cursor">>;
type RepliesQuery = Partial<Omit<ListLearningRepliesQuery, "cursor">>;
type RepliesInfiniteData = InfiniteData<LearningRepliesCacheResponse>;

export interface LessonInteractionCounts {
  comments: number;
  qna: number;
  notes: number;
  total: number;
}

export type LessonInteractionCountsOptions = {
  enabled?: boolean;
  /**
   * Start from this tab's copy of the counts for the remembered account
   * (see `readAccountCopy`): the lesson page's document shows them from
   * that copy before its scripts run, and its first render must agree.
   */
  fromTabCopy?: boolean;
};

export function usePopularDiscussions(options?: { enabled?: boolean }) {
  return useQuery<PublicPopularDiscussionsResponse, ApiError>({
    queryKey: learningInteractionKeys.popularDiscussions(),
    queryFn: () => learningInteractionsService.listPopularDiscussions(),
    enabled: options?.enabled ?? true,
    retry: false,
    staleTime: 60 * 1000,
  });
}

async function fetchLessonInteractionCounts(
  courseId: string,
  lessonId: string,
): Promise<LessonInteractionCounts> {
  await afterLessonSwitch();
  const response: LessonDiscussionCountsResponse =
    await learningInteractionsService.getLessonInteractionCounts(
      courseId,
      lessonId,
    );

  return {
    comments: response.comments,
    qna: response.questions,
    notes: response.notes,
    total: response.total,
  };
}

export function useLessonInteractionCounts(
  courseId: string | undefined,
  lessonId: string | undefined,
  options: LessonInteractionCountsOptions,
) {
  const queryKey = learningInteractionKeys.lessonInteractionCounts(
    courseId ?? "",
    lessonId ?? "",
  );
  const copy =
    options.fromTabCopy && courseId && lessonId
      ? () => readAccountCopy<LessonInteractionCounts>(queryKey)
      : undefined;
  return useQuery<LessonInteractionCounts, ApiError>({
    queryKey,
    queryFn: () => {
      if (!courseId || !lessonId) {
        throw new Error(
          "Course and lesson IDs are required for interaction counts.",
        );
      }
      return fetchLessonInteractionCounts(courseId, lessonId);
    },
    enabled: (options.enabled ?? true) && Boolean(courseId && lessonId),
    initialData: copy ? () => copy()?.value : undefined,
    initialDataUpdatedAt: copy ? () => copy()?.savedAt : undefined,
    retry: false,
    staleTime: 30 * 1000,
  });
}

function normalizeExistingInfiniteCache(
  queryClient: ReturnType<typeof useQueryClient>,
  queryKey: readonly unknown[],
  pageKeys: readonly string[],
): void {
  const existing = queryClient.getQueryData<unknown>(queryKey);
  if (!existing || isInfiniteCacheData(existing)) return;
  if (!pageKeys.some((key) => key in Object(existing))) return;
  queryClient.setQueryData(queryKey, {
    pages: [existing],
    pageParams: [null],
  });
}

function matchesAcceptedReply(
  reply: LearningReplyCacheItem,
  desiredAcceptedReplyId: string | null,
): boolean {
  return (
    desiredAcceptedReplyId !== null &&
    (String(reply.id) === desiredAcceptedReplyId ||
      getClientEntityId(reply) === desiredAcceptedReplyId ||
      getServerEntityId(reply) === desiredAcceptedReplyId)
  );
}

/** An entity's attachments as their ids, in one order. */
function attachmentIds(value: unknown): string {
  return Array.isArray(value)
    ? value
        .map((attachment) => String((attachment as { id?: unknown }).id))
        .sort()
        .join(",")
    : "";
}

function entityMatchesEditFields(
  entity: {
    content?: string;
    plainText?: string;
    visibility?: string;
    doc?: unknown;
    attachments?: unknown;
  },
  fields: OptimisticEditFields,
): boolean {
  return (
    (fields.content === undefined || entity.content === fields.content) &&
    (fields.plainText === undefined || entity.plainText === fields.plainText) &&
    (fields.visibility === undefined ||
      entity.visibility === fields.visibility) &&
    // A note document's change need not show in its digest (a picture,
    // a colour), so the document itself is compared.
    (fields.doc === undefined ||
      entity.doc === fields.doc ||
      JSON.stringify(entity.doc ?? null) === JSON.stringify(fields.doc)) &&
    // Its pictures by id: their addresses are signed afresh on each answer.
    (fields.attachments === undefined ||
      attachmentIds(entity.attachments) === attachmentIds(fields.attachments))
  );
}

export function projectThreadLocalState(
  thread: LearningThreadEntity,
): LearningThreadEntity {
  thread = projectThreadEditState(thread);
  const clientId = getClientEntityId(thread);
  const serverId = getServerEntityId(thread);
  const acceptedState = desiredStateCoordinator.getAcceptedAnswerState(
    serverId ?? clientId,
  );
  const desiredLiked = desiredStateCoordinator.getLikeProjection(
    "thread",
    clientId,
    serverId,
  );

  let next = thread;
  if (
    acceptedState &&
    next.acceptedAnswerId !== acceptedState.desiredAcceptedReplyId
  ) {
    next = {
      ...next,
      acceptedAnswerId: acceptedState.desiredAcceptedReplyId,
    };
  }
  if (desiredLiked !== undefined && Boolean(next.isLiked) !== desiredLiked) {
    next = {
      ...next,
      isLiked: desiredLiked,
      likesCount: calculateNextLikesCount(
        next.likesCount ?? 0,
        next.isLiked,
        desiredLiked,
      ),
    };
  }
  const replyDeletion =
    optimisticDeletionCoordinator.projectThreadReplyState(next);
  if (
    replyDeletion &&
    (next.repliesCount !== replyDeletion.repliesCount ||
      next.acceptedAnswerId !== replyDeletion.acceptedAnswerId)
  ) {
    next = {
      ...next,
      ...replyDeletion,
    };
  }
  return next;
}

function projectThreadEditState(
  thread: LearningThreadEntity,
): LearningThreadEntity {
  const record = optimisticEditCoordinator.findForEntity("thread", thread);
  if (!record) return thread;
  const fields = record.authoritative ?? record.optimistic;
  if (
    record.status === "confirmed" &&
    entityMatchesEditFields(thread, fields)
  ) {
    optimisticEditCoordinator.acknowledge("thread", record.clientId);
  }
  return {
    ...applyOptimisticEditFields(
      thread as unknown as {
        id: string | number;
        content?: string;
        plainText?: string;
        visibility?: string;
      },
      fields,
    ),
    id: record.clientId,
    clientId: record.clientId,
    serverId: record.serverId,
    creationStatus: "confirmed",
  } as LearningThreadEntity;
}

export function projectReplyLocalState(
  reply: LearningReplyCacheItem,
  threadId: string,
): LearningReplyCacheItem {
  reply = projectReplyEditState(reply);
  const clientId = getClientEntityId(reply);
  const serverId = getServerEntityId(reply);
  const acceptedState =
    desiredStateCoordinator.getAcceptedAnswerState(threadId);
  const desiredLiked = desiredStateCoordinator.getLikeProjection(
    "reply",
    clientId,
    serverId,
  );

  let next = reply;
  if (
    acceptedState &&
    Boolean(next.isAccepted) !==
      matchesAcceptedReply(next, acceptedState.desiredAcceptedReplyId)
  ) {
    next = {
      ...next,
      isAccepted: matchesAcceptedReply(
        next,
        acceptedState.desiredAcceptedReplyId,
      ),
    };
  }
  if (desiredLiked !== undefined && Boolean(next.isLiked) !== desiredLiked) {
    next = {
      ...next,
      isLiked: desiredLiked,
      likesCount: calculateNextLikesCount(
        next.likesCount ?? 0,
        next.isLiked,
        desiredLiked,
      ),
    };
  }
  return next;
}

function projectReplyEditState(
  reply: LearningReplyCacheItem,
): LearningReplyCacheItem {
  const record = optimisticEditCoordinator.findForEntity("reply", reply);
  if (!record) return reply;
  const fields = record.authoritative ?? record.optimistic;
  if (record.status === "confirmed" && entityMatchesEditFields(reply, fields)) {
    optimisticEditCoordinator.acknowledge("reply", record.clientId);
  }
  return {
    ...applyOptimisticEditFields(
      reply as unknown as {
        id: string | number;
        content?: string;
        plainText?: string;
        visibility?: string;
      },
      fields,
    ),
    id: record.clientId,
    clientId: record.clientId,
    serverId: record.serverId,
    creationStatus: "confirmed",
  } as LearningReplyCacheItem;
}

export function projectNoteLocalState(
  note: LearningNoteCacheItem,
): LearningNoteCacheItem {
  note = projectNoteEditState(note);
  const clientId = getClientEntityId(note);
  const serverId = getServerEntityId(note);
  const desiredLiked = desiredStateCoordinator.getLikeProjection(
    "note",
    clientId,
    serverId,
  );

  if (desiredLiked === undefined || Boolean(note.isLiked) === desiredLiked) {
    return note;
  }

  return {
    ...note,
    isLiked: desiredLiked,
    likesCount: calculateNextLikesCount(
      note.likesCount ?? 0,
      note.isLiked,
      desiredLiked,
    ),
  };
}

function projectNoteEditState(
  note: LearningNoteCacheItem,
): LearningNoteCacheItem {
  const record = optimisticEditCoordinator.findForEntity("note", note);
  if (!record) return note;
  const fields = record.authoritative ?? record.optimistic;
  if (record.status === "confirmed" && entityMatchesEditFields(note, fields)) {
    optimisticEditCoordinator.acknowledge("note", record.clientId);
  }
  return {
    ...applyOptimisticEditFields(
      note as unknown as {
        id: string | number;
        content?: string;
        plainText?: string;
        visibility?: string;
      },
      fields,
    ),
    id: record.clientId,
    clientId: record.clientId,
    serverId: record.serverId,
    creationStatus: "confirmed",
  } as LearningNoteCacheItem;
}

function noteMatchesQuery(
  note: LearningNoteCacheItem,
  query?: UserNotesQuery,
): boolean {
  if (!query) return true;
  if (query.courseId && query.courseId !== note.courseId) return false;
  if (query.lessonId && query.lessonId !== note.lessonId) return false;
  if (query.visibility && query.visibility !== note.visibility) return false;
  if (query.mine !== undefined && Boolean(query.mine) !== Boolean(note.isOwn)) {
    return false;
  }
  if (query.query) {
    const needle = query.query.toLowerCase();
    const searchable =
      `${note.title ?? ""} ${note.plainText} ${note.content}`.toLowerCase();
    if (!searchable.includes(needle)) return false;
  }
  if (query.tag && !note.tags.includes(query.tag)) return false;
  return true;
}

export function mergeNotesWithCreationRecords(
  response: LearningNotesListResponse,
  query: UserNotesQuery | undefined,
  records: readonly NoteCreationRecord[],
): LearningNotesCacheResponse {
  const notes: LearningNoteCacheItem[] = [...response.notes];
  let addedLocalNotes = 0;

  for (const record of records) {
    const localNote =
      record.status === "confirmed" &&
      record.serverNote &&
      record.serverNoteEntity
        ? record.serverNoteEntity
        : record.optimisticNote;
    if (!noteMatchesQuery(localNote, query)) continue;

    const existingIndex = notes.findIndex(
      (note) =>
        getClientEntityId(note) === record.clientId ||
        (record.serverId !== undefined &&
          getServerEntityId(note) === record.serverId),
    );

    if (existingIndex >= 0) {
      if (
        record.status === "confirmed" &&
        record.serverId !== undefined &&
        getServerEntityId(notes[existingIndex]!) === record.serverId
      ) {
        const existingNote = notes[existingIndex]!;
        notes[existingIndex] = {
          ...existingNote,
          id: record.clientId,
          clientId: record.clientId,
          serverId: record.serverId,
          creationStatus: "confirmed",
        };
      } else {
        notes[existingIndex] = localNote;
      }
    } else {
      notes.push(localNote);
      addedLocalNotes += 1;
    }
  }

  return {
    ...response,
    notes: notes.map(projectNoteLocalState),
    totalCount:
      response.totalCount === undefined
        ? response.totalCount
        : response.totalCount + addedLocalNotes,
  };
}

function threadMatchesQuery(
  thread: LearningThreadEntity,
  query?: LessonThreadsQuery,
): boolean {
  if (!query) return true;
  const normalizedKind = query.kind === "qna" ? "question" : query.kind;
  if (
    normalizedKind &&
    normalizedKind !== "all" &&
    thread.kind !== normalizedKind
  ) {
    return false;
  }
  if (query.courseId && query.courseId !== thread.courseId) return false;
  if (query.lessonId && query.lessonId !== thread.lessonId) return false;
  if (query.visibility && query.visibility !== thread.visibility) return false;
  if (
    query.mine !== undefined &&
    Boolean(query.mine) !== Boolean(thread.isOwn)
  ) {
    return false;
  }
  if (query.search) {
    const needle = query.search.toLowerCase();
    if (
      !`${thread.title ?? ""} ${thread.plainText} ${thread.content}`
        .toLowerCase()
        .includes(needle)
    ) {
      return false;
    }
  }
  if (query.status === "answered" && (thread.repliesCount ?? 0) <= 0) {
    return false;
  }
  if (query.status === "solved" && !thread.acceptedAnswerId) return false;
  if (
    query.status === "open" &&
    ((thread.repliesCount ?? 0) > 0 || thread.acceptedAnswerId)
  ) {
    return false;
  }
  return true;
}

export function mergeThreadsWithCreationRecords(
  response: LearningThreadsListResponse,
  query: LessonThreadsQuery | undefined,
  records: readonly ThreadCreationRecord[],
): LearningThreadCacheResponse {
  const threads: LearningThreadEntity[] = response.threads.map((thread) =>
    toLearningThreadEntity(thread),
  );

  for (const record of records) {
    const localThread =
      record.status === "confirmed" && record.serverThreadEntity
        ? record.serverThreadEntity
        : record.optimisticThread;
    if (!threadMatchesQuery(localThread, query)) continue;

    const existingIndex = threads.findIndex(
      (thread) =>
        getClientEntityId(thread) === record.clientId ||
        (record.serverId !== undefined &&
          getServerEntityId(thread) === record.serverId),
    );
    if (existingIndex >= 0) {
      if (
        record.status === "confirmed" &&
        record.serverId !== undefined &&
        getServerEntityId(threads[existingIndex]!) === record.serverId
      ) {
        const existingThread = threads[existingIndex]!;
        threads[existingIndex] = {
          ...existingThread,
          id: record.clientId,
          clientId: record.clientId,
          serverId: record.serverId,
          creationStatus: "confirmed",
        };
      } else {
        threads[existingIndex] = localThread;
      }
    } else {
      threads.push(localThread);
    }
  }

  return {
    ...response,
    threads: threads.map(projectThreadLocalState),
  };
}

export function mergeRepliesWithCreationRecords(
  response: LearningRepliesListResponse,
  threadId: string,
  records: readonly ReplyCreationRecord[],
): LearningRepliesCacheResponse {
  const replies: LearningReplyCacheItem[] = [...response.replies];
  let addedLocalReplies = 0;

  for (const record of records) {
    const localReply =
      record.status === "confirmed" && record.serverReply
        ? {
            ...record.serverReply,
            id: record.serverReply.id,
            threadId: record.serverReply.threadId,
            clientId: record.clientId,
            serverId: record.serverReply.id,
            creationStatus: "confirmed" as const,
            localSequence: record.localSequence,
          }
        : record.optimisticReply;
    const serverId = record.serverId ?? getServerEntityId(localReply);
    const existingIndex = serverId
      ? replies.findIndex((reply) => getServerEntityId(reply) === serverId)
      : -1;

    if (existingIndex >= 0) {
      replies[existingIndex] = {
        ...replies[existingIndex],
        ...localReply,
        clientId: record.clientId,
        serverId,
        creationStatus: "confirmed" as const,
        localSequence: record.localSequence,
      };
      continue;
    }

    replies.push(localReply);
    addedLocalReplies += 1;
  }

  const projectedReplies = replies.map((reply) =>
    projectReplyLocalState(reply, threadId),
  );
  return {
    ...response,
    replies: projectedReplies,
    totalCount:
      response.totalCount === undefined
        ? response.totalCount
        : response.totalCount + addedLocalReplies,
  };
}

export function useLessonThreads(
  courseId: string,
  lessonId: string,
  query?: LessonThreadsQuery,
  options?: { enabled?: boolean },
) {
  const queryClient = useQueryClient();
  const queryKey = learningInteractionKeys.lessonThreads(
    courseId,
    lessonId,
    query,
  );
  normalizeExistingInfiniteCache(queryClient, queryKey, ["threads"]);
  const result = useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam }) => {
      const response = await learningInteractionsService.listLessonThreads(
        courseId,
        lessonId,
        {
          ...query,
          ...(pageParam ? { cursor: pageParam } : {}),
        } as ListLearningThreadsQuery,
      );
      const page = {
        ...response,
        threads: response.threads.map((thread) =>
          toLearningThreadEntity(thread),
        ),
      };
      return pageParam === null
        ? mergeThreadsWithCreationRecords(
            page,
            query,
            interactionCreationCoordinator.getActiveThreadRecords({
              courseId,
              lessonId,
            }),
          )
        : {
            ...page,
            threads: page.threads.map(projectThreadLocalState),
          };
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: options?.enabled ?? Boolean(courseId && lessonId),
    staleTime: 30 * 1000,
  });
  useOptimisticDeletionRevision();
  return {
    ...result,
    data: result.data
      ? {
          ...result.data,
          pages: result.data.pages.map((page) => ({
            ...page,
            threads: page.threads.map(projectThreadLocalState),
          })),
        }
      : result.data,
  };
}

/**
 * Asks for a lesson's first page of discussions ahead of time, as
 * `useLessonDiscussions` would with the same query, so that switching the
 * list to it later finds it loaded. Nothing is asked for when a fresh copy
 * is already there.
 */
export function prefetchLessonDiscussions(
  queryClient: QueryClient,
  courseId: string,
  lessonId: string,
  query: LessonDiscussionsQuery,
) {
  if (!courseId || !lessonId) return Promise.resolve();
  return queryClient.prefetchInfiniteQuery({
    queryKey: learningInteractionKeys.lessonDiscussions(
      courseId,
      lessonId,
      query,
    ),
    queryFn: ({ pageParam }) =>
      learningInteractionsService.listLessonDiscussions(courseId, lessonId, {
        ...query,
        limit: 20,
        ...(pageParam ? { cursor: pageParam } : {}),
      } as ListLessonDiscussionsQuery),
    initialPageParam: null as string | null,
    staleTime: 30 * 1000,
    retry: false,
  });
}

/**
 * Offline, the lesson's list is the learner's own notes kept with the
 * download. Comments and questions are not kept, nor is a search answered.
 */
async function keptLessonNotes(
  offline: OfflineDataProvider,
  courseId: string,
  lessonId: string,
  query: LessonDiscussionsQuery | undefined,
): Promise<LessonDiscussionsListResponse | null> {
  const kind = query?.kind ?? "all";
  if ((kind !== "all" && kind !== "note") || query?.search) return null;
  const kept = (await offline.userNotes?.({
    courseId,
    lessonId,
    limit: 20,
  })) as LearningNotesListResponse | null | undefined;
  // "All" with no notes would read as a lesson nobody has written on.
  if (!kept || (kind === "all" && kept.notes.length === 0)) return null;
  const notes =
    query?.sort === "oldest" ? [...kept.notes].reverse() : kept.notes;
  return {
    items: notes.map((note) => ({
      sourceType: "note",
      identity: `note:${note.id}`,
      entityId: note.id,
      note,
    })),
    nextCursor: null,
  };
}

export function useLessonDiscussions(
  courseId: string,
  lessonId: string,
  query?: LessonDiscussionsQuery,
  options?: {
    enabled?: boolean;
    /**
     * The first page as the lesson's page was built with it: shown at once
     * and, being as old as the build, asked for again straight away.
     */
    initialPage?: { page: LessonDiscussionsListResponse; updatedAt: number };
    /** Show the last query's pages while this one's first page loads. */
    keepPreviousData?: boolean;
  },
) {
  const queryKey = learningInteractionKeys.lessonDiscussions(
    courseId,
    lessonId,
    query,
  );
  return useInfiniteQuery<
    LessonDiscussionsListResponse,
    ApiError,
    InfiniteData<LessonDiscussionsListResponse>,
    typeof queryKey,
    string | null
  >({
    queryKey,
    queryFn: async ({ pageParam }) => {
      // A lesson just picked in the player shows its video first.
      if (pageParam === null) await afterLessonSwitch();
      const load = () =>
        learningInteractionsService.listLessonDiscussions(courseId, lessonId, {
          ...query,
          limit: 20,
          ...(pageParam ? { cursor: pageParam } : {}),
        } as ListLessonDiscussionsQuery);
      if (pageParam) return load();
      return withOfflineFallback(load, (offline) =>
        keptLessonNotes(offline, courseId, lessonId, query),
      );
    },
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: options?.enabled ?? Boolean(courseId && lessonId),
    initialData: options?.initialPage
      ? { pages: [options.initialPage.page], pageParams: [null] }
      : undefined,
    initialDataUpdatedAt: options?.initialPage?.updatedAt,
    placeholderData: options?.keepPreviousData ? keepPreviousData : undefined,
    // Runs without a network too, for the notes kept on the device.
    networkMode: "offlineFirst",
    meta: OFFLINE_FALLBACK_META,
    retry: false,
    staleTime: 30 * 1000,
  });
}

export function useHubThreads(
  query?: ListLearningThreadsQuery,
  options?: { enabled?: boolean },
) {
  const queryClient = useQueryClient();
  const queryKey = learningInteractionKeys.hubThreads(query);
  normalizeExistingInfiniteCache(queryClient, queryKey, ["threads"]);
  const result = useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam }) => {
      const response = await learningInteractionsService.listHubThreads({
        ...query,
        ...(pageParam ? { cursor: pageParam } : {}),
      } as ListLearningThreadsQuery);
      return {
        ...response,
        threads: response.threads.map((thread) =>
          projectThreadLocalState(toLearningThreadEntity(thread)),
        ),
      };
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: options?.enabled ?? true,
    staleTime: 30 * 1000,
  });
  useOptimisticDeletionRevision();
  return {
    ...result,
    data: result.data
      ? {
          ...result.data,
          pages: result.data.pages.map((page) => ({
            ...page,
            threads: page.threads.map(projectThreadLocalState),
          })),
        }
      : result.data,
  };
}

export function useDiscussionsWorkspace(
  query?: DiscussionsWorkspaceQuery,
  options?: { enabled?: boolean },
) {
  const queryKey = learningInteractionKeys.discussionsWorkspace(query);
  return useInfiniteQuery<
    DiscussionsWorkspaceResponse,
    ApiError,
    InfiniteData<DiscussionsWorkspaceResponse>,
    typeof queryKey,
    string | null
  >({
    queryKey,
    queryFn: ({ pageParam }) =>
      learningInteractionsService.listDiscussionsWorkspace({
        ...query,
        ...(pageParam ? { cursor: pageParam } : {}),
      } as ListLearningThreadsQuery),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: options?.enabled ?? true,
    staleTime: 30 * 1000,
    // Moving to another numbered page (or page size) of the same list keeps
    // the page in view until the next one is in, rather than a skeleton.
    placeholderData: (previous, previousQuery) =>
      previousQuery &&
      sameWorkspaceListOtherPage(previousQuery.queryKey[3], query)
        ? previous
        : undefined,
  });
}

function sameWorkspaceListOtherPage(
  previous: unknown,
  next: DiscussionsWorkspaceQuery | undefined,
): boolean {
  if (!previous || typeof previous !== "object" || !next) return false;
  const withoutPaging = (value: Record<string, unknown>) => {
    const { page: _page, limit: _limit, ...rest } = value;
    void _page;
    void _limit;
    return JSON.stringify(rest);
  };
  return (
    withoutPaging(previous as Record<string, unknown>) ===
    withoutPaging(next as Record<string, unknown>)
  );
}

export function useDashboardRecentDiscussions(options?: {
  enabled?: boolean;
  mine?: boolean;
}) {
  const mine = options?.mine === true;
  const queryKey = learningInteractionKeys.dashboardRecentDiscussions(
    mine ? "mine" : "all",
  );
  return useQuery<DiscussionsWorkspaceResponse, ApiError>({
    queryKey,
    queryFn: () =>
      learningInteractionsService.listDiscussionsWorkspace({
        tab: "all",
        sort: "activity",
        limit: 10,
        ...(mine ? { mine: true } : {}),
      } as ListLearningThreadsQuery),
    enabled: options?.enabled ?? true,
    staleTime: 30 * 1000,
  });
}

export function useThreadDetails(
  threadId: string | undefined,
  options?: { enabled?: boolean },
) {
  const isPendingClientId =
    isClientEntityId(threadId) ||
    interactionCreationCoordinator.hasPendingClientId(threadId);
  const result = useQuery<LearningThreadEntity, ApiError>({
    queryKey: learningInteractionKeys.threadDetails(threadId ?? ""),
    queryFn: async () => {
      if (!threadId || isPendingClientId) {
        throw new Error("A confirmed server thread ID is required.");
      }
      return projectThreadLocalState(
        toLearningThreadEntity(
          await learningInteractionsService.getThread(threadId),
        ),
      );
    },
    enabled:
      (options?.enabled ?? Boolean(threadId)) &&
      Boolean(threadId) &&
      !isPendingClientId,
  });
  useOptimisticDeletionRevision();
  const data = result.data ? projectThreadLocalState(result.data) : result.data;
  return {
    ...result,
    data:
      data && optimisticDeletionCoordinator.isTombstoned("thread", data)
        ? undefined
        : data,
  };
}

export function useNoteDetails(
  noteId: string | undefined,
  options?: { enabled?: boolean },
) {
  const isPendingClientId =
    isClientEntityId(noteId) ||
    interactionCreationCoordinator.hasPendingClientId(noteId);
  const result = useQuery<LearningNoteCacheItem, ApiError>({
    queryKey: learningInteractionKeys.noteDetails(noteId ?? ""),
    queryFn: async () => {
      if (!noteId || isPendingClientId) {
        throw new Error("A confirmed server note ID is required.");
      }
      return projectNoteLocalState(
        await learningInteractionsService.getNote(noteId),
      );
    },
    enabled:
      (options?.enabled ?? Boolean(noteId)) &&
      Boolean(noteId) &&
      !isPendingClientId,
    staleTime: 30 * 1000,
  });
  useOptimisticDeletionRevision();
  return {
    ...result,
    data:
      result.data &&
      !optimisticDeletionCoordinator.isTombstoned("note", result.data)
        ? result.data
        : undefined,
  };
}

export function useThreadReplies(
  threadId: string | undefined,
  query?: RepliesQuery,
  options?: { enabled?: boolean },
) {
  const queryClient = useQueryClient();
  const queryKey = learningInteractionKeys.threadReplies(threadId ?? "", query);
  normalizeExistingInfiniteCache(queryClient, queryKey, ["replies"]);
  const result = useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam }) => {
      if (
        !threadId ||
        isClientEntityId(threadId) ||
        interactionCreationCoordinator.hasPendingClientId(threadId)
      ) {
        throw new Error("A confirmed server thread ID is required.");
      }
      const response = await learningInteractionsService.listReplies(threadId, {
        ...query,
        ...(pageParam ? { cursor: pageParam } : {}),
        limit: 20,
      });
      return pageParam === null
        ? mergeRepliesWithCreationRecords(
            response,
            threadId,
            interactionCreationCoordinator.getActiveReplyRecords(threadId),
          )
        : {
            ...response,
            replies: response.replies.map((reply) =>
              projectReplyLocalState(reply, threadId),
            ),
          };
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled:
      (options?.enabled ?? Boolean(threadId)) &&
      Boolean(threadId) &&
      !isClientEntityId(threadId) &&
      !interactionCreationCoordinator.hasPendingClientId(threadId),
  });
  useOptimisticDeletionRevision();
  if (!result.data) return result;
  const projectedPages = result.data.pages.map((page) => ({
    ...page,
    replies: page.replies.map((reply) =>
      projectReplyLocalState(reply, threadId ?? ""),
    ),
  }));
  const hiddenCount = projectedPages
    .flatMap((page) => page.replies)
    .filter((reply) =>
      optimisticDeletionCoordinator.isTombstoned("reply", reply),
    ).length;
  return {
    ...result,
    data: {
      ...result.data,
      pages: projectedPages.map((page, pageIndex) =>
        pageIndex === 0 && page.totalCount !== undefined
          ? {
              ...page,
              totalCount: Math.max(0, page.totalCount - hiddenCount),
            }
          : page,
      ),
    } as RepliesInfiniteData,
  };
}

export function useUserNotes(
  query?: UserNotesQuery,
  options?: { enabled?: boolean },
) {
  const queryClient = useQueryClient();
  const queryKey = learningInteractionKeys.notes(query);
  normalizeExistingInfiniteCache(queryClient, queryKey, ["notes"]);
  const result = useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam }) => {
      const load = () =>
        learningInteractionsService.listNotes({
          ...query,
          ...(pageParam ? { cursor: pageParam } : {}),
        } as ListLearningNotesQuery);
      // Only the first page is kept on the device.
      const response = pageParam
        ? await load()
        : await withOfflineFallback(load, async (offline) => {
            const kept = (await offline.userNotes?.({ ...query })) as
              LearningNotesListResponse | null | undefined;
            return kept ? { ...kept, nextCursor: null } : null;
          });
      if (pageParam !== null) {
        return {
          ...response,
          notes: response.notes.map((note) => projectNoteLocalState(note)),
        };
      }
      return mergeNotesWithCreationRecords(
        response,
        query,
        interactionCreationCoordinator.getActiveNoteRecords(query),
      );
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: options?.enabled ?? true,
    staleTime: 30 * 1000,
    ...OFFLINE_FALLBACK_QUERY,
  });
  useOptimisticDeletionRevision();
  return {
    ...result,
    data: result.data
      ? {
          ...result.data,
          pages: result.data.pages.map((page) => ({
            ...page,
            notes: page.notes.map(projectNoteLocalState),
          })),
        }
      : result.data,
  };
}

export function useReactionsQuery(
  targetType: EngagementTargetType,
  targetId: string | undefined,
  reactionFilter?: DiscussionReactionType | "all" | string,
  options?: { enabled?: boolean },
) {
  return useInfiniteQuery<ReactionsListResponse>({
    queryKey: learningInteractionKeys.reactions(
      targetType,
      targetId ?? "",
      reactionFilter,
    ),
    queryFn: ({ pageParam }) =>
      learningInteractionsService.listReactions({
        targetType,
        targetId: targetId!,
        reaction:
          reactionFilter && reactionFilter !== "all"
            ? (reactionFilter as DiscussionReactionType)
            : undefined,
        limit: 50,
        ...(pageParam ? { cursor: pageParam as string } : {}),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Boolean(targetId) && (options?.enabled ?? true),
    staleTime: 10 * 1000,
  });
}
