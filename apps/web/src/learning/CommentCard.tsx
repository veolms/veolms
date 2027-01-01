import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { ArrowBendUpLeftIcon as ArrowBendUpLeft } from "@phosphor-icons/react/ArrowBendUpLeft";
import { BellSimpleIcon as BellSimple } from "@phosphor-icons/react/BellSimple";
import { BookmarkSimpleIcon as BookmarkSimple } from "@phosphor-icons/react/BookmarkSimple";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { ChatCenteredDotsIcon as ChatCenteredDots } from "@phosphor-icons/react/ChatCenteredDots";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CopySimpleIcon as CopySimple } from "@phosphor-icons/react/CopySimple";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { FlagIcon as Flag } from "@phosphor-icons/react/Flag";
import { HouseIcon as House } from "@phosphor-icons/react/House";
import { LockIcon as Lock } from "@phosphor-icons/react/Lock";
import { LockOpenIcon as LockOpen } from "@phosphor-icons/react/LockOpen";
import { MarkdownLogoIcon as MarkdownLogo } from "@phosphor-icons/react/MarkdownLogo";
import { NotepadIcon as Notepad } from "@phosphor-icons/react/Notepad";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PushPinIcon as PushPin } from "@phosphor-icons/react/PushPin";
import { PushPinSlashIcon as PushPinSlash } from "@phosphor-icons/react/PushPinSlash";
import { QuestionIcon as Question } from "@phosphor-icons/react/Question";
import { ShareNetworkIcon as ShareNetwork } from "@phosphor-icons/react/ShareNetwork";
import { ThumbsUpIcon as ThumbsUp } from "@phosphor-icons/react/ThumbsUp";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { LoadingSpinnerIcon } from "../components/LoadingSpinner";
import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { CourseActionMenu, MenuAction, MenuDivider } from "../courses";
import type {
  DiscussionContent,
  DiscussionDraft,
  DiscussionEntryKind,
  DiscussionVisibility,
} from "./discussion-editor/types";
import { editFilesToSend, type EditFiles } from "./editFiles";
import { useKeptReplyEdit } from "./useKeptReplyEdit";
import {
  isKeepingEntryCentered,
  keepEntryCentered,
} from "./discussion/keepEntryCentered";
import {
  createDiscussionDraft,
  createEmptyDiscussionDraft,
  hasDiscussionDraftContent,
  markdownToPlainText,
} from "./discussion-editor/types";
import { DiscussionMarkdown } from "./discussion-editor/DiscussionMarkdown";
import { CodingQuestionContext } from "./discussion-editor/codingQuestionContext";
import { DiscussionEditor } from "./discussion-editor/DiscussionEditor";
import { NoteDocBodyLazy } from "./note-doc/NoteDocBodyLazy";
import { AttachmentComposerPreview } from "./discussion-attachments/AttachmentComposerPreview";
import { attachmentsBesidesPictures } from "./note-doc/notePictures";
import { copyTextToClipboard } from "../lib/clipboard";
import { canOpenShareSheet } from "../lib/share";
import { HighlightedText, useSearchHighlight } from "../lib/searchHighlight";
import { UndoDeleteButton } from "./useUndoableDeletion";
import { QueryClientContext } from "@tanstack/react-query";
import {
  useDeleteReply,
  useThreadReplies,
  useUpdateReply,
  desiredStateCoordinator,
  reconcileTopReactions,
} from "../services/learning-interactions";
import {
  optimisticDeletionCoordinator,
  useOptimisticDeletion,
} from "../services/learning-interactions/optimistic-deletion-coordinator";
import { optimisticEditCoordinator } from "../services/learning-interactions/optimistic-edit-coordinator";
import { adaptLearningReplyToCommentReply } from "./learning-replies.adapter";
import { useCurrentUser } from "../services/auth";
import { useCapabilities } from "../services/authorization/authorization.queries";
import { DiscussionAvatar } from "./DiscussionAvatar";
import { ProfileLink } from "../profiles/ProfileLink";
import {
  DiscussionAttachmentsList,
  type DiscussionAttachmentItem,
} from "./discussion-attachments";
import {
  getClientEntityId,
  getServerEntityId,
} from "../services/learning-interactions/interaction-entities";
import {
  flattenReplyPages,
  getReplyTotalCount,
} from "../services/learning-interactions/reply-pagination";
import { WaitingTime } from "../components/WaitingTime";
import { useIsWaiting } from "../services/waitingActions";
import type { CreatorHeart, DiscussionReactionType } from "@veolms/contracts";
import { CreatorHeartButton, PinnedLabel } from "./CreatorHeartButton";
import { useCommentTapGestures } from "./useCommentTapGestures";
import { useReplyHeartMutation } from "../services/learning-interactions/thread-marks";
import { useThreadStaffActions } from "./useThreadStaffActions";
import { askToDiscard } from "../shell/askFirst";
import { cheerLike } from "../components/likeFeedback";
import {
  ReactionButton,
  ReactionSummaryBadge,
  WhoReactedModal,
} from "./reactions";

export interface CommentReply {
  id: string | number;
  clientId?: string;
  serverId?: string;
  creationStatus?: "pending" | "confirmed";
  name: string;
  /** Opens their profile from the name and picture when present. */
  authorUsername?: string;
  time: string;
  /** When it was written, for the exact time on hover or tap. */
  createdAt?: string | number;
  avatar: string;
  text: string;
  content?: DiscussionContent;
  likes: number;
  liked?: boolean;
  userReaction?: DiscussionReactionType | null;
  topReactions?: DiscussionReactionType[];
  role?: "Instructor";
  /** The badge beside their name: a team title, or "Instructor". */
  badge?: string;
  isOwn?: boolean;
  isAccepted?: boolean;
  attachments?: DiscussionAttachmentItem[];
  /** The creator's heart, as on a comment. */
  creatorHeart?: CreatorHeart | null;
}

export interface Comment {
  id: string | number;
  clientId?: string;
  serverId?: string;
  creationStatus?: "pending" | "confirmed";
  name: string;
  /** Opens their profile from the name and picture when present. */
  authorUsername?: string;
  time: string;
  avatar: string;
  text: string;
  content?: DiscussionContent;
  visibility?: DiscussionVisibility;
  likes: number;
  liked?: boolean;
  userReaction?: DiscussionReactionType | null;
  topReactions?: DiscussionReactionType[];
  replies?: number;
  thread?: CommentReply[];
  repliesExpanded?: boolean;
  /**
   * The replies a search found in this comment (by their words or their
   * author's name): its replies open to show them while that search stands.
   */
  searchMatchedReplyIds?: readonly string[];
  isQuestion?: boolean;
  entryKind?: DiscussionEntryKind;
  attachment?: {
    name: string;
    meta: string;
  };
  attachments?: DiscussionAttachmentItem[];
  isOwn?: boolean;
  createdAt?: string | number;
  timestampSeconds?: number | null;
  role?: "Student" | "Instructor" | "Admin";
  /** The badge beside their name: a team title, or "Instructor". */
  badge?: string;
  acceptedAnswerId?: string | null;
  isSolved?: boolean;
  isLocked?: boolean;
  isBookmarked?: boolean;
  isFollowing?: boolean;
  courseId?: string;
  lessonId?: string | null;
  /** Set while staff keep it at the top of its lesson's discussion. */
  pinnedAt?: string | null;
  creatorHeart?: CreatorHeart | null;
}

interface CommentCardProps {
  comment: Comment;
  onLike: (
    id: string | number,
    liked: boolean,
    reaction?: DiscussionReactionType,
  ) => void;
  onOpenThread?: (id: string | number, focusComposer?: boolean) => void;
  onEdit?: (comment: Comment) => void;
  onDelete?: (id: string | number) => void;
  onEditFailure?: () => void;
  onDeleteFailure?: (message: string) => void;
  onReport?: (
    target:
      | {
          targetType: "thread" | "reply";
          targetId: string | number;
          authorName?: string;
          serverId?: string;
          /** A reply's comment, which its link opens. */
          parentThreadId?: string | number;
        }
      | (string | number),
  ) => void;
  onToggleAcceptReply?: (
    threadId: string | number,
    replyId: string | number,
    accepted: boolean,
    serverReplyId?: string,
  ) => Promise<boolean> | void;
  onToggleLockThread?: (
    threadId: string | number,
    isLocked: boolean,
  ) => Promise<boolean> | void;
  onToggleBookmark?: (
    id: string | number,
    bookmarked: boolean,
  ) => Promise<boolean> | void;
  onToggleFollow?: (
    id: string | number,
    following: boolean,
  ) => Promise<boolean> | void;
  onSeekToTimestamp?: (seconds: number) => void;
  onCopyTextNotice?: (message: string) => void;
  isBackendMode?: boolean;
  currentUserId?: string;
  /**
   * May lock any thread and accept any answer: the course's creator, or a
   * role that moderates every course (decided in Discussion, as the API does).
   */
  canModerate?: boolean;
  courseId?: string;
  canParticipate?: boolean;
  /**
   * For a visitor who cannot take part here (not signed in, or without the
   * course): likes are still shown, and liking asks them to log in or get
   * access instead. Without it, likes show only to those who can like.
   */
  onParticipationRequired?: () => void;
  canEdit?: boolean;
  canDelete?: boolean;
  isDeepLinkTarget?: boolean;
  /**
   * A link pointed at this entry: once the card is on screen its highlight
   * pulses, then `onHighlightShown` is called.
   */
  isHighlighted?: boolean;
  onHighlightShown?: () => void;
  /**
   * Marks the entry a link led to with a tint of the accent colour behind
   * it and an accent bar on its leading edge (no text label). In the
   * lesson's list the tint runs out through the lesson panel's side padding
   * to its edges, while the entry's content stays in line with the others.
   */
  showHighlightedLabel?: boolean;
  /** Its look while highlighted, where it is not the usual bar. */
  highlightClass?: string;
  /**
   * The link that led here, while its highlight stands: a reply in this
   * comment to show and highlight as well, and whether it came from an
   * email (the card then says so, with a Clear button).
   */
  linkedHighlight?: LinkedCommentHighlight | null;
  constrainToContainer?: boolean;
  /** Opens the replies, as when a reply is being written outside the card. */
  showReplies?: boolean;
  /** The post's own address, where the page's address does not lead to it. */
  shareUrl?: string;
}

export interface LinkedCommentHighlight {
  /** A reply in the comment that the link points at, if any. */
  replyId: string | null;
  viaEmail: boolean;
  /** Whether the visitor has scrolled, tapped or typed since the link. */
  hasVisitorActed: () => boolean;
  /** Takes the highlights off the comment and the reply. */
  onClear: () => void;
}

/**
 * How many pages of replies are fetched looking for the reply a link points
 * at. One the server no longer returns (deleted, or hidden by staff) stops
 * the search here: the comment stays highlighted on its own.
 */
const LINKED_REPLY_PAGE_LIMIT = 20;

export const CommentCard = React.memo(function CommentCard({
  comment,
  onLike,
  onOpenThread,
  onEdit = () => undefined,
  onDelete = () => undefined,
  onEditFailure = () => undefined,
  onDeleteFailure = () => undefined,
  onReport = () => undefined,
  onToggleAcceptReply,
  onToggleLockThread,
  onToggleBookmark,
  onToggleFollow,
  onSeekToTimestamp,
  onCopyTextNotice,
  isBackendMode = false,
  currentUserId,
  canModerate = false,
  courseId,
  canParticipate = true,
  onParticipationRequired,
  canEdit = true,
  canDelete = true,
  isDeepLinkTarget = false,
  isHighlighted = false,
  onHighlightShown,
  showHighlightedLabel = false,
  highlightClass = "max-sm:mt-4 bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] shadow-[inset_3px_0_0_var(--accent)]",
  linkedHighlight = null,
  constrainToContainer = false,
  showReplies = false,
  shareUrl,
}: CommentCardProps) {
  const articleRef = useRef<HTMLElement>(null);
  const codingAssignmentId = useContext(CodingQuestionContext);
  // Where the press that ends in a click began. A press that travelled
  // (selecting text by dragging) is a selection, not a click on the card.
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const article = articleRef.current;
    if (!isHighlighted || !article) return undefined;
    if (
      typeof article.animate !== "function" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      onHighlightShown?.();
      return undefined;
    }

    let animation: Animation | undefined;
    const play = () => {
      const accent =
        getComputedStyle(article).getPropertyValue("--accent").trim() ||
        "currentColor";
      const tint = (amount: number) =>
        `color-mix(in srgb, ${accent} ${amount}%, transparent)`;
      const edge = (amount: number) => `inset 3px 0 0 ${tint(amount)}`;
      // Two soft pulses that settle on the resting tint the card keeps.
      animation = article.animate(
        [
          { backgroundColor: tint(10), boxShadow: edge(100) },
          { backgroundColor: tint(26), boxShadow: edge(100), offset: 0.15 },
          { backgroundColor: tint(10), boxShadow: edge(100), offset: 0.4 },
          { backgroundColor: tint(24), boxShadow: edge(100), offset: 0.6 },
          { backgroundColor: tint(10), boxShadow: edge(100) },
        ],
        { duration: 2800, delay: 200, easing: "ease-in-out" },
      );
      animation.onfinish = () => onHighlightShown?.();
    };

    // Wait until the card is in view, so the pulse is not spent while the
    // page is still scrolling to it.
    if (typeof IntersectionObserver !== "function") {
      play();
      return () => animation?.cancel();
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        play();
      },
      { threshold: 0.6 },
    );
    observer.observe(article);
    return () => {
      observer.disconnect();
      animation?.cancel();
    };
  }, [isHighlighted, onHighlightShown]);
  const queryClient = useContext(QueryClientContext);
  const [localLiked, setLocalLiked] = useState<boolean | null>(null);
  const [localReaction, setLocalReaction] = useState<
    DiscussionReactionType | null | undefined
  >(undefined);
  const [localLikes, setLocalLikes] = useState<number | null>(null);
  const [localTopReactions, setLocalTopReactions] = useState<
    DiscussionReactionType[] | null
  >(null);

  useEffect(() => {
    setLocalLiked(null);
    setLocalReaction(undefined);
    setLocalLikes(null);
    setLocalTopReactions(null);
  }, [
    comment.id,
    comment.liked,
    comment.userReaction,
    comment.likes,
    comment.topReactions,
  ]);

  const isCommentLiked =
    localLiked !== null ? localLiked : Boolean(comment.liked);
  const activeUserReaction =
    localReaction !== undefined
      ? localReaction
      : (comment.userReaction ?? (comment.liked ? "like" : null));
  const activeLikes = localLikes !== null ? localLikes : (comment.likes ?? 0);
  const activeTopReactions =
    localTopReactions !== null
      ? localTopReactions
      : (comment.topReactions ?? (activeLikes > 0 ? ["like"] : []));
  const [whoReactedTarget, setWhoReactedTarget] = useState<{
    type: "thread" | "reply" | "note";
    id: string;
  } | null>(null);
  const [repliesOpen, setRepliesOpen] = useState(
    comment.repliesExpanded ?? false,
  );
  const [replyComposerOpen, setReplyComposerOpen] = useState(false);
  const [replyDraft, setReplyDraft] = useState<DiscussionDraft>(
    createEmptyDiscussionDraft,
  );
  const [localReplies, setLocalReplies] = useState<CommentReply[]>(
    comment.thread ?? [],
  );
  const entryKind =
    comment.entryKind ?? (comment.isQuestion ? "question" : "comment");
  const isNote = entryKind === "note";
  const showEngagement = !isNote || comment.visibility === "public";
  const entryLabel =
    entryKind === "question" ? "Q&A" : isNote ? "Note" : "Comment";

  const clientId = getClientEntityId(comment);
  const serverId = getServerEntityId(comment);
  const deletion = useOptimisticDeletion(
    isNote ? "note" : "thread",
    clientId,
    serverId,
  );
  // Drawn again when a change of it starts to wait: it may be edited then.
  useIsWaiting(serverId);
  const isEditing = optimisticEditCoordinator.isEditing(
    isNote ? "note" : "thread",
    clientId,
  );
  const isBackendEntity = Boolean(isBackendMode && serverId);
  const threadId = serverId;
  const { data: authUser } = useCurrentUser();
  const effectiveUserId = currentUserId ?? authUser?.id;
  const isQuestion = entryKind === "question" || Boolean(comment.isQuestion);
  const canLock =
    canParticipate && !isNote && (Boolean(comment.isOwn) || canModerate);
  const canAcceptAnswer =
    canParticipate && isQuestion && (Boolean(comment.isOwn) || canModerate);
  const staff = useThreadStaffActions({
    thread: {
      id: isNote ? undefined : serverId,
      courseId: comment.courseId ?? courseId,
      lessonId: comment.lessonId,
      isPublic: (comment.visibility ?? "public") === "public",
      pinnedAt: comment.pinnedAt,
      creatorHeart: comment.creatorHeart,
    },
    canModerate,
    onNotice: onCopyTextNotice,
  });
  // Double tap likes, triple tap opens the thread.
  const tapGestures = useCommentTapGestures({
    onOpenThread:
      onOpenThread && !isNote ? () => onOpenThread(comment.id) : undefined,
  });

  const {
    data: repliesData,
    isLoading: isRepliesLoading,
    isError: isRepliesError,
    refetch: refetchReplies,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useThreadReplies(threadId, undefined, {
    enabled: isBackendEntity && repliesOpen && !isNote,
  });

  const updateReplyMutation = useUpdateReply(threadId);
  const deleteReplyMutation = useDeleteReply(threadId);

  const backendReplies = useMemo<CommentReply[]>(() => {
    return flattenReplyPages(repliesData, threadId ?? "").map((reply) =>
      adaptLearningReplyToCommentReply(reply),
    );
  }, [repliesData, threadId]);

  const effectiveReplies = isBackendEntity ? backendReplies : localReplies;

  const unloadedReplyCount = Math.max(
    0,
    (comment.replies ?? 0) - (comment.thread?.length ?? 0),
  );
  const backendCount = getReplyTotalCount(repliesData);
  const replyCount = isBackendEntity
    ? backendCount !== undefined
      ? backendCount
      : (comment.replies ?? 0)
    : unloadedReplyCount + localReplies.length;
  const hasReplies = !isNote && replyCount > 0;

  const toggleReplies = () => {
    if (!hasReplies) return;
    setRepliesOpen((open) => !open);
  };

  // A link to a reply in this comment opens its replies, fetches pages of
  // them until that reply is in, and brings it into view once.
  const linkedReplyId = isNote ? null : (linkedHighlight?.replyId ?? null);
  const linkedReplyFound = Boolean(
    linkedReplyId &&
    effectiveReplies.some(
      (reply) => getServerEntityId(reply) === linkedReplyId,
    ),
  );
  useEffect(() => {
    if (linkedReplyId) setRepliesOpen(true);
  }, [linkedReplyId]);
  useEffect(() => {
    if (showReplies) setRepliesOpen(true);
  }, [showReplies]);
  // A search that found replies in this comment opens them the same way, so
  // each result shows what matched without opening anything. The words are
  // highlighted in them like in the comment.
  const searchQuery = useSearchHighlight().trim();
  const searchMatchedReplyIds =
    !isNote && searchQuery ? (comment.searchMatchedReplyIds ?? []) : [];
  const searchMatchedRepliesKey = searchMatchedReplyIds.join(",");
  useEffect(() => {
    if (searchMatchedRepliesKey) setRepliesOpen(true);
  }, [searchMatchedRepliesKey]);
  const loadedReplyIds = new Set(
    effectiveReplies.map((reply) => getServerEntityId(reply)),
  );
  const wantedRepliesMissing =
    Boolean(linkedReplyId && !linkedReplyFound) ||
    searchMatchedReplyIds.some((id) => !loadedReplyIds.has(id));
  const linkedReplyPagesRef = useRef(0);
  useEffect(() => {
    linkedReplyPagesRef.current = 0;
  }, [linkedReplyId, searchMatchedRepliesKey]);
  useEffect(() => {
    if (
      !wantedRepliesMissing ||
      !repliesOpen ||
      !hasNextPage ||
      isFetchingNextPage ||
      isFetchNextPageError ||
      linkedReplyPagesRef.current >= LINKED_REPLY_PAGE_LIMIT
    ) {
      return;
    }
    linkedReplyPagesRef.current += 1;
    void fetchNextPage();
  }, [
    fetchNextPage,
    hasNextPage,
    isFetchNextPageError,
    isFetchingNextPage,
    repliesOpen,
    wantedRepliesMissing,
  ]);
  const scrolledToLinkedReplyRef = useRef<string | null>(null);
  const hasVisitorActed = linkedHighlight?.hasVisitorActed;
  useEffect(() => {
    if (
      !linkedReplyId ||
      !linkedReplyFound ||
      scrolledToLinkedReplyRef.current === linkedReplyId
    ) {
      return undefined;
    }
    let late: ReturnType<typeof keepEntryCentered> | undefined;
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(
        `discussion-entry-${linkedReplyId}`,
      );
      if (!target) return;
      scrolledToLinkedReplyRef.current = linkedReplyId;
      // A reply that arrives late leaves a page the visitor has moved.
      if (hasVisitorActed?.()) return;
      // On a phone opened by a link, `keepEntryCentered` places it under
      // the video; this would be a second, different scroll. A reply that
      // arrives after it has stopped looking gets its own.
      if (document.querySelector("[data-learning-player-held]")) {
        if (!isKeepingEntryCentered()) {
          late = keepEntryCentered(target.id, 8);
        }
        return;
      }
      target.scrollIntoView({
        block: "center",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      late?.stop();
    };
  }, [hasVisitorActed, linkedReplyFound, linkedReplyId]);

  useEffect(() => {
    if (!isBackendMode) {
      setLocalReplies(comment.thread ?? []);
    }
  }, [isBackendMode, comment.thread]);

  const addReply = () => {
    const text = replyDraft.plainText.trim();
    if (!hasDiscussionDraftContent(replyDraft)) return;
    setLocalReplies((current) => [
      ...current,
      {
        id: Date.now(),
        name: "Ashi Singh",
        time: "Just now",
        avatar: "",
        text,
        content: replyDraft,
        likes: 0,
        isOwn: true,
      },
    ]);
    setReplyDraft(createEmptyDiscussionDraft());
    setReplyComposerOpen(false);
    setRepliesOpen(true);
  };

  const updateReply = (id: string | number, draft: DiscussionDraft) => {
    const text = draft.plainText.trim();
    setLocalReplies((current) =>
      current.map((reply) =>
        reply.id === id
          ? { ...reply, text, content: draft, time: "Just now (edited)" }
          : reply,
      ),
    );
  };

  const handleEditReply = async (
    replyId: string | number,
    draft: DiscussionDraft,
    addedFiles: EditFiles,
    onRefused?: () => void,
  ): Promise<boolean> => {
    if (isBackendEntity) {
      const reply = effectiveReplies.find(
        (candidate) => getClientEntityId(candidate) === String(replyId),
      );
      const serverReplyId = reply ? getServerEntityId(reply) : undefined;
      if (!reply || !serverReplyId) return false;
      const files = editFilesToSend(addedFiles, reply.attachments, {
        courseId: courseId ?? "",
        lessonId: comment.lessonId ?? "",
        codingAssignmentId,
      });
      try {
        const request = updateReplyMutation.mutateAsync({
          replyId: serverReplyId,
          payload: {
            content: draft.markdown || draft.plainText.trim(),
          },
          __optimistic: {
            clientId: getClientEntityId(reply),
            serverId: serverReplyId,
            baseline: {
              content: reply.content?.markdown ?? reply.text,
              plainText: reply.content?.plainText ?? reply.text,
              ...files?.baseline,
            },
            optimistic: {
              content: draft.markdown || draft.plainText.trim(),
              plainText: draft.plainText,
              ...files?.optimistic,
            },
          },
          ...files?.upload,
        });
        void request.catch(() => {
          onRefused?.();
          onEditFailure();
        });
        return true;
      } catch {
        return false;
      }
    } else if (isBackendMode) {
      return false;
    } else {
      updateReply(replyId, draft);
      return true;
    }
  };

  const handleDeleteReply = async (
    replyId: string | number,
  ): Promise<boolean> => {
    if (isBackendEntity) {
      const reply = effectiveReplies.find(
        (candidate) => getClientEntityId(candidate) === String(replyId),
      );
      const serverReplyId = reply ? getServerEntityId(reply) : undefined;
      const replyClientId = reply ? getClientEntityId(reply) : undefined;
      if (
        !serverReplyId ||
        !replyClientId ||
        optimisticEditCoordinator.isEditing("reply", replyClientId)
      ) {
        return false;
      }
      return Boolean(
        optimisticDeletionCoordinator.begin({
          kind: "reply",
          clientId: replyClientId,
          serverId: serverReplyId,
          parentClientId: clientId,
          parentServerId: serverId,
          parentRepliesCount: replyCount,
          queryClient,
          commit: () => deleteReplyMutation.mutateAsync(serverReplyId),
          onFailure: () =>
            onDeleteFailure("Couldn't delete this reply. Please try again."),
        }),
      );
    } else if (isBackendMode) {
      return false;
    } else {
      setLocalReplies((current) =>
        current.filter((item) => item.id !== replyId),
      );
      return true;
    }
  };

  const handleLikeReply = (
    replyId: string | number,
    desiredLiked?: boolean,
    reaction?: DiscussionReactionType,
  ) => {
    if (isBackendEntity) {
      const reply = effectiveReplies.find(
        (r) => getClientEntityId(r) === String(replyId),
      );
      if (!reply) return;
      const currentLiked = Boolean(reply?.liked);
      const nextLiked =
        desiredLiked !== undefined
          ? desiredLiked
          : reaction
            ? true
            : !currentLiked;
      desiredStateCoordinator.setLiked({
        targetType: "reply",
        targetId: String(replyId),
        serverId: getServerEntityId(reply),
        threadId: threadId!,
        desiredLiked: nextLiked,
        reaction,
        currentBaseline: currentLiked,
        currentBaselineReaction:
          reply.userReaction !== undefined
            ? reply.userReaction
            : currentLiked
              ? "like"
              : null,
        lessonContext: courseId ? { courseId, lessonId: "" } : undefined,
        queryClient,
        pendingTarget: !getServerEntityId(reply),
      });
    } else if (isBackendMode) {
      return;
    } else {
      setLocalReplies((current) =>
        current.map((r) => {
          if (r.id !== replyId) return r;
          const prevLiked = Boolean(r.liked);
          const nextLiked =
            desiredLiked !== undefined ? desiredLiked : !prevLiked;
          const delta = (nextLiked ? 1 : 0) - (prevLiked ? 1 : 0);
          return {
            ...r,
            liked: nextLiked,
            userReaction: nextLiked ? (reaction ?? "like") : null,
            likes: Math.max(0, r.likes + delta),
          };
        }),
      );
    }
  };

  if (deletion.phase === "deleting" || deletion.phase === "deleted") {
    return null;
  }

  const noteDoc = comment.content?.noteDoc;
  const markdownBody = (
    <DiscussionMarkdown
      content={comment.content ?? createDiscussionDraft(comment.text)}
      label={`${entryLabel} by ${comment.name}`}
      linkedAttachments={comment.attachments}
      enableInlineTimestamps={Boolean(onSeekToTimestamp)}
      onSeekToTimestamp={onSeekToTimestamp}
      preserveSoftBreaks
      className="mt-1 pr-0 text-[0.9375rem]! leading-relaxed! text-(--text)! sm:pr-10 sm:text-base!"
    />
  );
  // The pictures a note's document draws are in the note, not under it.
  const listedAttachments = attachmentsBesidesPictures(
    comment.attachments ?? [],
    noteDoc,
  );

  return (
    <article
      ref={articleRef}
      id={`discussion-entry-${clientId}`}
      data-discussion-entry={entryKind}
      data-note-id={isNote ? (serverId ?? clientId) : undefined}
      aria-current={isDeepLinkTarget ? "location" : undefined}
      tabIndex={isDeepLinkTarget ? -1 : undefined}
      data-deletion-pending={deletion.hidden || undefined}
      data-tap-gesture=""
      style={tapGestures.style}
      onMouseDown={tapGestures.onMouseDown}
      className={`relative ${constrainToContainer ? "-mx-(--learning-lesson-content-inset) px-(--learning-lesson-content-inset) py-3.5 sm:py-4" : "-mx-3 px-3 py-3.5 sm:-mx-4 sm:px-4 sm:py-4"} ${hasReplies ? "cursor-pointer transition-[background-color,box-shadow] duration-200 ease-out hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] active:bg-[color-mix(in_srgb,var(--text)_7%,transparent)]" : ""} ${isDeepLinkTarget ? "focus:outline-2 focus:outline-offset-2 focus:outline-(--accent)" : ""} ${deletion.hidden ? "min-h-19" : ""} ${showHighlightedLabel ? highlightClass : ""}`}
      onPointerDown={(event) => {
        pressStartRef.current = { x: event.clientX, y: event.clientY };
      }}
      onClick={(event) => {
        tapGestures.onClick(event);
        if (!hasReplies) return;
        const pressStart = pressStartRef.current;
        pressStartRef.current = null;
        // Selecting text, by dragging or by a double or triple click, opens
        // and closes nothing: only a plain click on the card does.
        const moved =
          pressStart !== null &&
          Math.hypot(
            event.clientX - pressStart.x,
            event.clientY - pressStart.y,
          ) > 4;
        const selection = window.getSelection();
        const selectedHere =
          selection !== null &&
          !selection.isCollapsed &&
          selection.anchorNode !== null &&
          event.currentTarget.contains(selection.anchorNode);
        if (moved || selectedHere || event.detail > 1) return;
        const target = event.target;
        if (
          target instanceof Element &&
          target.closest(
            "button,a,input,textarea,select,[contenteditable=true],[role=menu],[role=menuitem],[data-discussion-atomic-editor]",
          )
        ) {
          return;
        }
        event.stopPropagation();
        toggleReplies();
      }}
    >
      {linkedHighlight?.viaEmail && (
        <p
          className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-(--muted)"
          data-testid="discussion-opened-from-email"
        >
          <span>Opened from your email</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              linkedHighlight.onClear();
            }}
            className="rounded font-semibold text-(--accent-ink,var(--accent)) underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          >
            Clear
          </button>
        </p>
      )}
      <div
        inert={deletion.hidden ? true : undefined}
        className={`grid transition-[grid-template-rows,opacity,transform] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none ${deletion.hidden ? "pointer-events-none -translate-y-1 grid-rows-[0fr] opacity-0" : "translate-y-0 grid-rows-[1fr] opacity-100"}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="relative flex gap-3 sm:gap-3.5">
            <ProfileLink
              username={comment.authorUsername}
              variant="picture"
              className="relative z-10"
            >
              <DiscussionAvatar
                src={comment.avatar}
                className="relative z-10 size-10 sm:size-11"
              />
            </ProfileLink>

            <div className="min-w-0 flex-1">
              {!isNote && comment.pinnedAt ? (
                <PinnedLabel className="mb-1" />
              ) : null}
              <div
                data-comment-meta
                className="relative flex items-start gap-2 pr-9"
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                  <h2 className="text-[0.9375rem] font-bold text-(--text)">
                    <ProfileLink
                      username={comment.authorUsername}
                      variant="name"
                    >
                      <HighlightedText text={comment.name} />
                      {comment.isOwn ? " (You)" : null}
                    </ProfileLink>
                  </h2>
                  {comment.badge && (
                    <span className="rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                      {comment.badge}
                    </span>
                  )}
                  {comment.visibility && comment.visibility !== "public" && (
                    <span className="rounded-lg bg-(--hover) px-2 py-1 text-[11px] font-medium capitalize text-(--muted)">
                      {comment.visibility}
                    </span>
                  )}
                  <span
                    data-comment-time-separator
                    aria-hidden="true"
                    className="text-[0.8125rem] text-(--muted)"
                  >
                    ·
                  </span>
                  {/* The date alone is shown; the pointer brings up the
                      full moment it was written, to the second. */}
                  <WaitingTime
                    clientId={comment.clientId}
                    value={comment.createdAt}
                    label={comment.time}
                    className="text-[0.8125rem] text-(--muted)"
                  />
                  <span
                    role="img"
                    aria-label={entryLabel}
                    title={entryLabel}
                    data-entry-kind-icon={entryKind}
                    className={`inline-flex size-5 items-center justify-center ${
                      entryKind === "note"
                        ? "text-amber-700 [[data-theme=dark]_&]:text-amber-300"
                        : entryKind === "question"
                          ? "text-violet-700 [[data-theme=dark]_&]:text-violet-400"
                          : "text-sky-700 [[data-theme=dark]_&]:text-sky-400"
                    }`}
                  >
                    {entryKind === "note" ? (
                      <Notepad size={17} weight="bold" aria-hidden="true" />
                    ) : entryKind === "question" ? (
                      <Question size={17} weight="bold" aria-hidden="true" />
                    ) : (
                      <ChatCenteredDots
                        data-comment-entry-icon
                        size={17}
                        weight="bold"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                  {Boolean(comment.isLocked) && (
                    <span
                      data-testid="thread-locked-badge"
                      className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400"
                      title="Locked"
                    >
                      <Lock size={12} weight="bold" aria-hidden="true" />
                      <span>Locked</span>
                    </span>
                  )}
                  {Boolean(comment.isBookmarked) && (
                    <span
                      data-testid="thread-bookmarked-badge"
                      className="inline-flex items-center gap-1 rounded-md bg-[color-mix(in_srgb,var(--text)_6%,transparent)] px-1.5 py-0.5 text-[11px] font-medium text-(--text-secondary)"
                      title="Bookmarked"
                    >
                      <BookmarkSimple
                        size={12}
                        weight="bold"
                        aria-hidden="true"
                      />
                      <span>Bookmarked</span>
                    </span>
                  )}
                  {!isNote && Boolean(comment.isFollowing) && (
                    <span
                      data-testid="thread-following-badge"
                      className="inline-flex items-center gap-1 rounded-md bg-[color-mix(in_srgb,var(--text)_6%,transparent)] px-1.5 py-0.5 text-[11px] font-medium text-(--text-secondary)"
                      title="Following"
                    >
                      <BellSimple size={12} weight="bold" aria-hidden="true" />
                      <span>Following</span>
                    </span>
                  )}
                  {/* As on the Discussions page: the username on its own
                      line under the name. */}
                  {comment.authorUsername && (
                    <span className="-mt-1 basis-full truncate text-[0.8125rem] text-(--muted)">
                      <ProfileLink
                        username={comment.authorUsername}
                        variant="name"
                      >
                        @
                        <HighlightedText
                          text={comment.authorUsername.replace(/^@+/, "")}
                        />
                      </ProfileLink>
                    </span>
                  )}
                </div>
                <CommentActionMenu
                  name={comment.name}
                  kind={entryKind}
                  textToCopy={comment.content?.markdown ?? comment.text}
                  onCopyTextNotice={onCopyTextNotice}
                  isOwn={Boolean(comment.isOwn)}
                  canEdit={
                    canParticipate &&
                    canEdit &&
                    (!isBackendMode || (Boolean(serverId) && !isEditing))
                  }
                  canDelete={
                    canParticipate &&
                    canDelete &&
                    (!isBackendMode || (Boolean(serverId) && !isEditing))
                  }
                  onEdit={() => onEdit(comment)}
                  staffActions={
                    <ThreadStaffMenuItems staff={staff} kind={entryKind} />
                  }
                  canShare={!isNote || comment.visibility !== "private"}
                  onShare={() =>
                    serverId
                      ? shareDiscussionEntry(
                          serverId,
                          comment.name,
                          comment.text,
                          {
                            isNote: comment.entryKind === "note",
                            url: shareUrl,
                          },
                        )
                      : undefined
                  }
                  onDelete={() => {
                    void onDelete(comment.id);
                  }}
                  onReport={() =>
                    onReport?.({
                      targetType: "thread",
                      targetId: comment.id,
                      authorName: comment.name,
                    })
                  }
                  canLock={canLock}
                  isLocked={Boolean(comment.isLocked)}
                  onToggleLock={() => {
                    if (onToggleLockThread) {
                      void onToggleLockThread(comment.id, !comment.isLocked);
                    }
                  }}
                  isBookmarked={Boolean(comment.isBookmarked)}
                  onToggleBookmark={
                    canParticipate && onToggleBookmark
                      ? () => {
                          void Promise.resolve(
                            onToggleBookmark(comment.id, !comment.isBookmarked),
                          ).catch(() => {});
                        }
                      : undefined
                  }
                  isFollowing={Boolean(comment.isFollowing)}
                  onToggleFollow={
                    canParticipate && onToggleFollow
                      ? () => {
                          void Promise.resolve(
                            onToggleFollow(comment.id, !comment.isFollowing),
                          ).catch(() => {});
                        }
                      : undefined
                  }
                  className="absolute -top-1 right-0 z-20 shrink-0"
                />
              </div>

              {noteDoc ? (
                // A note written in the notes editor reads as written; its
                // digest shows while the reader loads.
                <NoteDocBodyLazy
                  doc={noteDoc}
                  attachments={comment.content?.noteAttachments ?? []}
                  label={`${entryLabel} by ${comment.name}`}
                  headingIdPrefix={`note-${serverId ?? clientId}-`}
                  className="mt-1 max-w-[72ch] pr-0 sm:pr-10"
                  fallback={markdownBody}
                />
              ) : (
                markdownBody
              )}

              {listedAttachments.length > 0 ? (
                <DiscussionAttachmentsList attachments={listedAttachments} />
              ) : comment.attachment && !isNote ? (
                <div className="mt-3 flex w-fit max-w-full items-center gap-3 rounded-xl bg-[color-mix(in_srgb,var(--surface)_80%,transparent)] px-3.5 py-2.5 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_12%,transparent)]">
                  <FileText
                    size={26}
                    weight="light"
                    className="shrink-0 text-(--text)"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-(--text)">
                      {comment.attachment.name}
                    </p>
                    <p className="mt-0.5 text-xs text-(--muted)">
                      {comment.attachment.meta}
                    </p>
                  </div>
                </div>
              ) : null}

              {showEngagement && (
                <div
                  data-comment-engagement
                  className="mt-2 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-(--muted) sm:text-sm"
                >
                  {(canParticipate || onParticipationRequired) && (
                    <ReactionButton
                      liked={isCommentLiked}
                      userReaction={activeUserReaction}
                      count={activeLikes}
                      canParticipate={canParticipate}
                      onParticipationRequired={onParticipationRequired}
                      onToggle={(desiredLiked, reaction) => {
                        const prevLiked = isCommentLiked;
                        const nextLiked = desiredLiked;
                        const nextReaction = desiredLiked
                          ? (reaction ?? "like")
                          : null;
                        const delta = (nextLiked ? 1 : 0) - (prevLiked ? 1 : 0);
                        const nextLikes = Math.max(0, activeLikes + delta);
                        const nextTop = reconcileTopReactions(
                          activeTopReactions,
                          activeUserReaction,
                          nextReaction,
                          nextLikes,
                        );
                        setLocalLiked(nextLiked);
                        setLocalReaction(nextReaction);
                        setLocalLikes(nextLikes);
                        setLocalTopReactions(nextTop);
                        onLike(comment.id, desiredLiked, reaction);
                      }}
                    />
                  )}

                  {activeLikes > 0 && (
                    <ReactionSummaryBadge
                      topReactions={activeTopReactions}
                      totalCount={activeLikes}
                      onClick={() => {
                        setWhoReactedTarget({
                          type: isNote ? "note" : "thread",
                          id: String(
                            getServerEntityId(comment) ||
                              getClientEntityId(comment),
                          ),
                        });
                      }}
                    />
                  )}

                  {!isNote && replyCount > 0 && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleReplies();
                      }}
                      aria-expanded={repliesOpen}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-1.5 font-medium text-(--accent-ink,var(--accent)) transition-colors hover:text-(--accent-ink,var(--accent)) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)"
                    >
                      View {replyCount} {replyCount === 1 ? "reply" : "replies"}
                      <CaretDown
                        size={16}
                        className={`transition-transform duration-200 ${repliesOpen ? "rotate-180" : ""}`}
                      />
                    </button>
                  )}

                  {!isNote && comment.isLocked && (
                    <span
                      data-testid="inline-locked-indicator"
                      className="inline-flex min-h-9 items-center gap-1.5 px-1.5 text-xs font-medium text-amber-700 dark:text-amber-400"
                      title="Discussion is locked"
                    >
                      <Lock size={14} weight="bold" aria-hidden="true" />
                      <span>Locked</span>
                    </span>
                  )}

                  {!isNote &&
                    (!comment.isLocked || onOpenThread) &&
                    (canParticipate || Boolean(onOpenThread)) && (
                      <button
                        type="button"
                        aria-label={comment.isLocked ? "View thread" : "Reply"}
                        title={comment.isLocked ? "View thread" : "Reply"}
                        data-reply-action={!comment.isLocked ? "" : undefined}
                        data-discussion-thread-trigger={
                          onOpenThread ? "true" : undefined
                        }
                        onClick={(event) => {
                          event.stopPropagation();
                          if (onOpenThread)
                            onOpenThread(comment.id, !comment.isLocked);
                          else if (!comment.isLocked && canParticipate)
                            setReplyComposerOpen((open) => !open);
                        }}
                        aria-expanded={replyComposerOpen}
                        className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg px-1.5 transition-colors hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)"
                      >
                        <ArrowBendUpLeft
                          data-reply-icon
                          size={20}
                          weight="bold"
                          className="origin-center scale-x-[1.16]"
                          aria-hidden="true"
                        />
                      </button>
                    )}

                  {!isNote && (
                    <CreatorHeartButton
                      heart={comment.creatorHeart}
                      canGive={staff.canMark}
                      onToggle={staff.setHeart}
                    />
                  )}
                </div>
              )}

              {replyComposerOpen &&
                !onOpenThread &&
                !isNote &&
                !comment.isLocked &&
                canParticipate && (
                  <div className="mt-3 flex max-w-2xl items-end gap-2">
                    <label className="min-w-0 flex-1">
                      <span className="sr-only">Reply to {comment.name}</span>
                      <span className="block min-h-12 overflow-hidden rounded-lg border bg-(--surface) [border-color:color-mix(in_srgb,var(--text)_14%,transparent)] focus-within:[border-color:color-mix(in_srgb,var(--accent)_70%,transparent)]">
                        <DiscussionEditor
                          value={replyDraft}
                          documentId={`reply-new-${comment.id}`}
                          label={`Reply to ${comment.name}`}
                          placeholderText={`Reply to ${comment.name}…`}
                          className="min-h-12 max-h-40"
                          courseId={courseId}
                          mentionsEnabled={true}
                          onChange={setReplyDraft}
                          // Enter posts (Shift+Enter for a new line), as in
                          // the comment box.
                          onSubmitShortcut={() => {
                            if (hasDiscussionDraftContent(replyDraft)) {
                              addReply();
                            }
                          }}
                        />
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={addReply}
                      disabled={!hasDiscussionDraftContent(replyDraft)}
                      className="h-10 rounded-lg bg-(--accent) px-3 text-xs font-semibold text-(--on-accent) transition-colors hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
                    >
                      Reply
                    </button>
                  </div>
                )}
            </div>
          </div>

          {repliesOpen && !isNote && (
            <div
              className="mt-2.5 space-y-2.5"
              data-testid="inline-replies-container"
            >
              {isBackendEntity && isRepliesLoading && !repliesData ? (
                <div
                  className="grid min-h-20 place-items-center py-4"
                  data-testid="learning-replies-loading"
                  role="status"
                  aria-label="Loading replies"
                >
                  <LoadingSpinnerIcon size={20} />
                </div>
              ) : isBackendEntity && isRepliesError && !repliesData ? (
                <div
                  className="py-4 text-center"
                  data-testid="learning-replies-error"
                >
                  <p className="text-sm font-semibold text-(--text)">
                    Failed to load replies
                  </p>
                  <button
                    type="button"
                    onClick={() => refetchReplies()}
                    className="mt-2 inline-flex items-center rounded-lg bg-(--surface) px-2.5 py-1 text-xs font-semibold text-(--text) shadow-sm ring-1 ring-inset ring-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:bg-(--hover)"
                  >
                    Retry
                  </button>
                </div>
              ) : effectiveReplies.length > 0 ? (
                effectiveReplies.map((reply) => (
                  <ReplyCard
                    key={reply.clientId ?? reply.id}
                    reply={reply}
                    isBackendMode={isBackendMode}
                    isQuestion={isQuestion}
                    canParticipate={canParticipate}
                    onParticipationRequired={onParticipationRequired}
                    isAccepted={
                      Boolean(comment.acceptedAnswerId) &&
                      comment.acceptedAnswerId ===
                        String(getServerEntityId(reply) ?? reply.id)
                    }
                    canAcceptAnswer={canAcceptAnswer}
                    onToggleAccept={(replyId, accepted) =>
                      onToggleAcceptReply?.(
                        comment.id,
                        replyId,
                        accepted,
                        getServerEntityId(reply),
                      )
                    }
                    onReply={() => {
                      if (onOpenThread) onOpenThread(comment.id, true);
                      else setReplyComposerOpen(true);
                    }}
                    onEdit={handleEditReply}
                    onDelete={handleDeleteReply}
                    onLike={handleLikeReply}
                    onOpenWhoReacted={(replyId) =>
                      setWhoReactedTarget({ type: "reply", id: replyId })
                    }
                    canHeart={staff.canMark}
                    threadServerId={getServerEntityId(comment)}
                    onOpenThread={
                      onOpenThread ? () => onOpenThread(comment.id) : undefined
                    }
                    onReport={() =>
                      onReport?.({
                        targetType: "reply",
                        targetId: reply.id,
                        authorName: reply.name,
                        serverId: getServerEntityId(reply),
                        parentThreadId: comment.id,
                      })
                    }
                    onSeekToTimestamp={onSeekToTimestamp}
                    onCopyTextNotice={onCopyTextNotice}
                    parentThreadId={comment.id}
                    shareUrl={shareUrl}
                    courseId={courseId}
                    isLinked={Boolean(
                      linkedReplyId &&
                      getServerEntityId(reply) === linkedReplyId,
                    )}
                  />
                ))
              ) : (
                <div
                  className="py-4 text-center text-xs text-(--muted)"
                  data-testid="learning-replies-empty"
                >
                  No replies yet.
                </div>
              )}
              {isBackendEntity && hasNextPage && (
                <div className="flex justify-center pt-1">
                  {isFetchNextPageError ? (
                    <button
                      type="button"
                      onClick={() => void fetchNextPage()}
                      className="inline-flex items-center rounded-lg bg-(--surface) px-2.5 py-1 text-xs font-semibold text-(--text) shadow-sm ring-1 ring-inset ring-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:bg-(--hover)"
                    >
                      Retry loading replies
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isFetchingNextPage}
                      onClick={() => void fetchNextPage()}
                      data-testid="learning-replies-load-more"
                      aria-busy={isFetchingNextPage}
                      aria-label={
                        isFetchingNextPage ? "Loading more replies" : undefined
                      }
                      className="inline-flex items-center rounded-lg bg-(--surface) px-2.5 py-1 text-xs font-semibold text-(--text) shadow-sm ring-1 ring-inset ring-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:bg-(--hover) disabled:cursor-wait disabled:opacity-60"
                    >
                      {isFetchingNextPage ? (
                        <LoadingSpinnerIcon size={16} />
                      ) : (
                        "Load more replies"
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {deletion.pending && (
        <UndoDeleteButton
          name={comment.name}
          seconds={deletion.seconds}
          onUndo={deletion.undo}
          className="absolute top-5 right-0"
        />
      )}
      {whoReactedTarget && (
        <WhoReactedModal
          isOpen={Boolean(whoReactedTarget)}
          onClose={() => setWhoReactedTarget(null)}
          targetType={whoReactedTarget.type}
          targetId={whoReactedTarget.id}
        />
      )}
    </article>
  );
});

interface ReplyCardProps {
  parentThreadId?: string | number;
  reply: CommentReply;
  isBackendMode?: boolean;
  isQuestion?: boolean;
  canParticipate?: boolean;
  /** See CommentCard's: liking asks a visitor to log in or get access. */
  onParticipationRequired?: () => void;
  canAcceptAnswer?: boolean;
  isAccepted?: boolean;
  onToggleAccept?: (
    replyId: string | number,
    accepted: boolean,
    serverReplyId?: string,
  ) => void;
  onReply: () => void;
  onEdit: (
    replyId: string | number,
    draft: DiscussionDraft,
    addedFiles: EditFiles,
    onRefused?: () => void,
  ) => Promise<boolean> | void;
  onDelete: (replyId: string | number) => Promise<boolean> | void;
  onLike: (
    replyId: string | number,
    desiredLiked?: boolean,
    reaction?: DiscussionReactionType,
  ) => void;
  onOpenWhoReacted?: (replyId: string) => void;
  onReport: () => void;
  onSeekToTimestamp?: (seconds: number) => void;
  onCopyTextNotice?: (message: string) => void;
  courseId?: string;
  /**
   * The reply a link points at: highlighted more strongly than the comment
   * around it, which carries the link's own highlight.
   */
  isLinked?: boolean;
  /** Course staff on a public post: may give the creator's heart. */
  canHeart?: boolean;
  /** The post's id on the server, where its replies are kept. */
  threadServerId?: string;
  /** Opens the thread the reply is in (a triple tap). */
  onOpenThread?: () => void;
  /** See CommentCard's: the post's own address. */
  shareUrl?: string;
}

function ReplyCard({
  parentThreadId,
  reply,
  isBackendMode = false,
  isQuestion = false,
  canParticipate = true,
  onParticipationRequired,
  canAcceptAnswer = false,
  isAccepted = false,
  onToggleAccept,
  onReply,
  onEdit,
  onDelete,
  onLike,
  onOpenWhoReacted,
  onReport,
  onSeekToTimestamp,
  onCopyTextNotice,
  courseId,
  isLinked = false,
  canHeart = false,
  threadServerId,
  onOpenThread,
  shareUrl,
}: ReplyCardProps) {
  // Double tap likes the reply, triple tap opens its thread.
  const tapGestures = useCommentTapGestures({ onOpenThread });
  const heartMutation = useReplyHeartMutation({
    onError: (error) =>
      onCopyTextNotice?.(error.message || "That change could not be saved."),
  });
  const {
    editing,
    editDraft,
    editUnsaved,
    editorRound,
    editorFocus,
    editFiles,
    addEditFile,
    removeEditFile,
    setEditText,
    typeEdit,
    closeSentEdit,
    cancelEdit,
    putEditBack,
  } = useKeptReplyEdit(reply);
  const [editError, setEditError] = useState("");
  const [localLiked, setLocalLiked] = useState<boolean | null>(null);
  const [localReaction, setLocalReaction] = useState<
    DiscussionReactionType | null | undefined
  >(undefined);
  const [localLikes, setLocalLikes] = useState<number | null>(null);
  const [localTopReactions, setLocalTopReactions] = useState<
    DiscussionReactionType[] | null
  >(null);

  useEffect(() => {
    setLocalLiked(null);
    setLocalReaction(undefined);
    setLocalLikes(null);
    setLocalTopReactions(null);
  }, [
    reply.id,
    reply.liked,
    reply.userReaction,
    reply.likes,
    reply.topReactions,
  ]);

  const isReplyLiked = localLiked !== null ? localLiked : Boolean(reply.liked);
  const activeReplyReaction =
    localReaction !== undefined
      ? localReaction
      : (reply.userReaction ?? (reply.liked ? "like" : null));
  const replyLikesCount = localLikes !== null ? localLikes : (reply.likes ?? 0);
  const activeReplyTopReactions =
    localTopReactions !== null
      ? localTopReactions
      : (reply.topReactions ?? (replyLikesCount > 0 ? ["like"] : []));
  const replyClientId = getClientEntityId(reply);
  const replyServerId = getServerEntityId(reply);
  const deletion = useOptimisticDeletion("reply", replyClientId, replyServerId);
  const isEditing = optimisticEditCoordinator.isEditing("reply", replyClientId);
  const canGiveHeart =
    canHeart && Boolean(courseId && replyServerId && threadServerId);

  const saveEdit = async () => {
    if (!hasDiscussionDraftContent(editDraft)) return;
    setEditError("");
    const submitted = editDraft.markdown || editDraft.plainText.trim();
    const result = await onEdit(reply.id, editDraft, editFiles, () => {
      putEditBack(submitted, editFiles);
      setEditError("Failed to update reply. Please try again.");
    });
    if (result !== false) {
      closeSentEdit(editFiles);
    } else {
      setEditError("Failed to update reply. Please try again.");
    }
  };

  if (deletion.phase === "deleting" || deletion.phase === "deleted") {
    return null;
  }

  return (
    <article
      id={`discussion-entry-${reply.id}`}
      data-deletion-pending={deletion.hidden || undefined}
      data-tap-gesture=""
      style={tapGestures.style}
      onMouseDown={tapGestures.onMouseDown}
      onClick={tapGestures.onClick}
      data-linked-reply={isLinked || undefined}
      aria-current={isLinked ? "location" : undefined}
      className={`relative pl-8 sm:pl-14 ${deletion.hidden ? "min-h-10" : ""} ${isLinked ? "rounded-xl bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] py-2 pr-2 shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--accent)_70%,transparent)]" : ""}`}
    >
      <div
        inert={deletion.hidden ? true : undefined}
        className={`grid transition-[grid-template-rows,opacity,transform] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none ${deletion.hidden ? "pointer-events-none -translate-y-1 grid-rows-[0fr] opacity-0" : "translate-y-0 grid-rows-[1fr] opacity-100"}`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="relative flex gap-3">
            <ProfileLink
              username={reply.authorUsername}
              variant="picture"
              className="relative z-10"
            >
              <DiscussionAvatar
                src={reply.avatar}
                className="relative z-10 size-9 sm:size-10"
                loading="lazy"
                width={40}
                height={40}
              />
            </ProfileLink>

            <div className="min-w-0 flex-1">
              <div
                data-reply-meta
                className="relative flex items-start gap-2 pr-9"
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 className="text-[0.9375rem] font-bold text-(--text)">
                    <ProfileLink username={reply.authorUsername} variant="name">
                      <HighlightedText text={reply.name} />
                      {reply.isOwn ? " (You)" : null}
                    </ProfileLink>
                  </h3>
                  {isAccepted ? <AcceptedAnswerBadge /> : null}
                  {reply.badge && (
                    <span className="rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                      {reply.badge}
                    </span>
                  )}
                  <span
                    data-reply-time-separator
                    aria-hidden="true"
                    className="text-[0.8125rem] text-(--muted)"
                  >
                    ·
                  </span>
                  <WaitingTime
                    clientId={reply.clientId}
                    value={reply.createdAt}
                    label={reply.time}
                    className="text-[0.8125rem] text-(--muted)"
                  />
                  {reply.authorUsername && (
                    <span className="-mt-1 basis-full truncate text-[0.8125rem] text-(--muted)">
                      <ProfileLink
                        username={reply.authorUsername}
                        variant="name"
                      >
                        @
                        <HighlightedText
                          text={reply.authorUsername.replace(/^@+/, "")}
                        />
                      </ProfileLink>
                    </span>
                  )}
                </div>
                <CommentActionMenu
                  name={reply.name}
                  kind="reply"
                  canAcceptAnswer={canAcceptAnswer}
                  isAccepted={isAccepted}
                  onToggleAccept={() => onToggleAccept?.(reply.id, !isAccepted)}
                  textToCopy={reply.content?.markdown ?? reply.text}
                  onCopyTextNotice={onCopyTextNotice}
                  isOwn={Boolean(reply.isOwn)}
                  canEdit={
                    canParticipate &&
                    (!isBackendMode || Boolean(getServerEntityId(reply)))
                  }
                  onEdit={() =>
                    setEditText(
                      (current) =>
                        current ?? reply.content?.markdown ?? reply.text,
                    )
                  }
                  onShare={() =>
                    shareDiscussionEntry(reply.id, reply.name, reply.text, {
                      parentThreadId,
                      url:
                        shareUrl &&
                        `${shareUrl}&reply=${replyServerId ?? reply.id}`,
                    })
                  }
                  canDelete={
                    canParticipate &&
                    (!isBackendMode || (Boolean(replyServerId) && !isEditing))
                  }
                  onDelete={() => {
                    void onDelete(reply.id);
                  }}
                  onReport={onReport}
                  className="absolute -top-1 -right-1 z-20 shrink-0"
                />
              </div>

              {editing && canParticipate ? (
                <div data-unsaved-writing={editUnsaved || undefined}>
                  <InlineEditForm
                    documentId={`reply-edit-${reply.id}-${editorRound}`}
                    autoFocus={editorFocus}
                    label={`Edit reply by ${reply.name}`}
                    value={editDraft}
                    courseId={courseId}
                    mentionsEnabled={true}
                    onChange={(value) => typeEdit(value.markdown)}
                    files={editFiles}
                    onAddFile={addEditFile}
                    onRemoveFile={removeEditFile}
                    onFileError={(message) => setEditError(message ?? "")}
                    unsaved={editUnsaved}
                    onCancel={() => {
                      cancelEdit();
                      setEditError("");
                    }}
                    onSave={saveEdit}
                  />
                  {editError && (
                    <p role="alert" className="mt-1 text-xs text-(--danger)">
                      {editError}
                    </p>
                  )}
                </div>
              ) : (
                <DiscussionMarkdown
                  content={reply.content ?? createDiscussionDraft(reply.text)}
                  label={`Reply by ${reply.name}`}
                  linkedAttachments={reply.attachments}
                  enableInlineTimestamps={Boolean(onSeekToTimestamp)}
                  onSeekToTimestamp={onSeekToTimestamp}
                  preserveSoftBreaks
                  className="mt-1 pr-0 text-[0.9375rem]! leading-relaxed! text-(--text)! sm:pr-10 sm:text-base!"
                />
              )}

              {reply.attachments && reply.attachments.length > 0 && (
                <DiscussionAttachmentsList attachments={reply.attachments} />
              )}

              <div
                data-reply-engagement
                className="mt-1.5 flex min-h-9 items-center gap-4 text-xs text-(--muted) sm:text-sm"
              >
                {(canParticipate || onParticipationRequired) && (
                  <ReactionButton
                    liked={isReplyLiked}
                    userReaction={activeReplyReaction}
                    count={replyLikesCount}
                    canParticipate={canParticipate}
                    onParticipationRequired={onParticipationRequired}
                    onToggle={(desiredLiked, reaction) => {
                      const prevLiked = isReplyLiked;
                      const nextLiked = desiredLiked;
                      const nextReaction = desiredLiked
                        ? (reaction ?? "like")
                        : null;
                      const delta = (nextLiked ? 1 : 0) - (prevLiked ? 1 : 0);
                      const nextLikes = Math.max(0, replyLikesCount + delta);
                      const nextTop = reconcileTopReactions(
                        activeReplyTopReactions,
                        activeReplyReaction,
                        nextReaction,
                        nextLikes,
                      );
                      setLocalLiked(nextLiked);
                      setLocalReaction(nextReaction);
                      setLocalLikes(nextLikes);
                      setLocalTopReactions(nextTop);
                      onLike(reply.id, desiredLiked, reaction);
                    }}
                    noun="reply"
                    iconSize={16}
                  />
                )}
                {replyLikesCount > 0 && (
                  <ReactionSummaryBadge
                    topReactions={activeReplyTopReactions}
                    totalCount={replyLikesCount}
                    onClick={() => {
                      onOpenWhoReacted?.(
                        String(replyServerId || replyClientId || reply.id),
                      );
                    }}
                  />
                )}
                {canParticipate && (
                  <button
                    type="button"
                    aria-label="Reply"
                    title="Reply"
                    data-reply-action
                    onClick={onReply}
                    className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg px-1.5 transition-colors hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)"
                  >
                    <ArrowBendUpLeft
                      data-reply-icon
                      size={20}
                      weight="bold"
                      className="origin-center scale-x-[1.16]"
                      aria-hidden="true"
                    />
                  </button>
                )}
                <CreatorHeartButton
                  heart={reply.creatorHeart}
                  canGive={canGiveHeart}
                  size="sm"
                  onToggle={(give) => {
                    if (!courseId || !replyServerId || !threadServerId) return;
                    heartMutation.mutate({
                      reply: {
                        id: replyServerId,
                        threadId: threadServerId,
                        courseId,
                        creatorHeart: reply.creatorHeart,
                      },
                      give,
                    });
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
      {deletion.pending && (
        <UndoDeleteButton
          name={reply.name}
          seconds={deletion.seconds}
          onUndo={deletion.undo}
          compact
          className="absolute top-0 right-2"
        />
      )}
    </article>
  );
}

interface InlineEditFormProps {
  documentId: string;
  label: string;
  value: DiscussionDraft;
  courseId?: string;
  mentionsEnabled?: boolean;
  autoFocus?: boolean;
  onChange: (value: DiscussionDraft) => void;
  /** Files added to the edit, by pasting or dropping them in. */
  files: EditFiles;
  onAddFile: (file: EditFiles[number]) => void;
  onRemoveFile: (id: string) => void;
  onFileError: (message: string | null) => void;
  /** Whether cancelling would lose something: then it is asked about first. */
  unsaved: boolean;
  onCancel: () => void;
  onSave: () => void;
}

export function InlineEditForm({
  documentId,
  label,
  value,
  courseId,
  mentionsEnabled = true,
  autoFocus = true,
  onChange,
  files,
  onAddFile,
  onRemoveFile,
  onFileError,
  unsaved,
  onCancel,
  onSave,
}: InlineEditFormProps) {
  const cancel = () => (unsaved ? askToDiscard(onCancel) : onCancel());
  const formRef = useRef<HTMLDivElement>(null);
  // The last reply's form opens below the edge, behind the reply box.
  useEffect(() => {
    formRef.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div
      ref={formRef}
      className="mt-2 max-w-2xl"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        // Never the thread's around it. Pressed while writing, the editor
        // has taken it already: for its name list, or to cancel.
        event.stopPropagation();
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        event.preventDefault();
        cancel();
      }}
    >
      <div className="min-h-18 overflow-hidden rounded-lg border bg-(--surface) [border-color:color-mix(in_srgb,var(--text)_18%,transparent)] focus-within:[border-color:color-mix(in_srgb,var(--accent)_70%,transparent)]">
        <DiscussionEditor
          value={value}
          documentId={documentId}
          label={label}
          placeholderText="Write a reply…"
          autoFocus={autoFocus}
          className="min-h-18 max-h-56"
          courseId={courseId}
          mentionsEnabled={mentionsEnabled}
          onChange={onChange}
          onAttachmentError={onFileError}
          onAttachmentSelected={onAddFile}
          onEscape={cancel}
        />
        <AttachmentComposerPreview
          attachments={files}
          onRemove={onRemoveFile}
        />
      </div>
      <div className="mt-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={cancel}
          className="h-9 rounded-lg px-3 text-xs font-semibold text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={!hasDiscussionDraftContent(value)}
          className="h-9 rounded-lg bg-(--accent) px-3 text-xs font-semibold text-(--on-accent) transition-colors hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
        >
          Save
        </button>
      </div>
    </div>
  );
}

interface CommentActionMenuProps {
  name: string;
  /** Pin, home page: staff items shown after the copy items. */
  staffActions?: React.ReactNode;
  kind: DiscussionEntryKind | "reply";
  isOwn: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  canLock?: boolean;
  isLocked?: boolean;
  onToggleLock?: () => void;
  canAcceptAnswer?: boolean;
  isAccepted?: boolean;
  onToggleAccept?: () => void;
  isBookmarked?: boolean;
  onToggleBookmark?: () => void;
  isFollowing?: boolean;
  onToggleFollow?: () => void;
  /**
   * The post as written, in Markdown. "Copy text" copies it as readable
   * text (no Markdown signs, a table as tab-separated rows); "Copy
   * Markdown" copies it as it is.
   */
  textToCopy?: string;
  onCopyTextNotice?: (message: string) => void;
  onEdit: () => void;
  /**
   * Resolves to whether a link was copied; to nothing when the share was
   * handed to the device's own share sheet.
   */
  onShare: () => void | Promise<boolean | undefined>;
  /** Your own private note has no Share: no one else can open its link. */
  canShare?: boolean;
  onDelete: () => void;
  onReport: () => void;
  className: string;
}

/** How long a "Copied" label stays up before its menu closes. */
const COPIED_LABEL_MS = 1300;

type CopyItem = "share" | "text" | "markdown";

export function CommentActionMenu({
  name,
  kind,
  isOwn,
  canEdit = true,
  canDelete = true,
  canLock = false,
  isLocked = false,
  onToggleLock,
  canAcceptAnswer = false,
  isAccepted = false,
  onToggleAccept,
  isBookmarked = false,
  onToggleBookmark,
  isFollowing = false,
  onToggleFollow,
  textToCopy,
  onCopyTextNotice,
  onEdit,
  onShare,
  canShare = true,
  onDelete,
  onReport,
  staffActions,
  className,
}: CommentActionMenuProps) {
  const [open, setOpen] = useState(false);
  // Moderators of every course may delete anyone's comment, Q&A, reply or
  // note (the API takes discussion.moderate through an academy-wide role).
  const { data: currentUser } = useCurrentUser();
  const moderatesEveryCourse = useCapabilities({
    enabled: Boolean(currentUser),
  }).canOnCourse("discussion.moderate", null);
  const isNote = kind === "note";
  const actionLabel = kind === "question" ? "Q&A" : isNote ? "note" : kind;
  const menuLabel =
    actionLabel === "Q&A"
      ? actionLabel
      : actionLabel[0]?.toUpperCase() + actionLabel.slice(1);
  const canBookmark = Boolean(onToggleBookmark);
  const canFollow =
    (kind === "comment" || kind === "question") && Boolean(onToggleFollow);
  // Copying answers inside the menu: the item that was chosen turns into
  // "Copied" for a moment, then the menu closes.
  const [copyResult, setCopyResult] = useState<{
    item: CopyItem;
    copied: boolean;
  } | null>(null);
  const showCopyResult = (item: CopyItem, copied: boolean) => {
    setCopyResult({ item, copied });
    window.setTimeout(() => setCopyResult(null), COPIED_LABEL_MS + 200);
  };
  const copyLabel = (item: CopyItem, label: string, done: string) =>
    copyResult?.item === item
      ? copyResult.copied
        ? done
        : "Couldn't copy"
      : label;
  const copyIcon = (item: CopyItem, icon: typeof CopySimple) =>
    copyResult?.item === item && copyResult.copied ? CheckCircle : icon;

  const deleteOthersAction =
    moderatesEveryCourse && canDelete ? (
      <>
        <MenuDivider />
        <MenuAction
          Icon={Trash}
          label={`Delete ${actionLabel}`}
          destructive
          onClick={onDelete}
        />
      </>
    ) : null;
  const shareAction = (
    <MenuAction
      Icon={copyIcon("share", ShareNetwork)}
      label={copyLabel("share", `Share ${actionLabel}`, "Link copied")}
      stayOpenMs={COPIED_LABEL_MS}
      onClick={() => {
        void Promise.resolve(onShare()).then((copied) => {
          if (typeof copied === "boolean") showCopyResult("share", copied);
        });
      }}
    />
  );
  const copyTextAction = textToCopy?.trim() ? (
    <>
      <MenuAction
        Icon={copyIcon("text", CopySimple)}
        label={copyLabel("text", "Copy text", "Copied")}
        stayOpenMs={COPIED_LABEL_MS}
        onClick={() => {
          void copyTextToClipboard(markdownToPlainText(textToCopy)).then(
            (copied) => showCopyResult("text", copied),
          );
        }}
      />
      <MenuAction
        Icon={copyIcon("markdown", MarkdownLogo)}
        label={copyLabel("markdown", "Copy Markdown", "Copied")}
        stayOpenMs={COPIED_LABEL_MS}
        onClick={() => {
          void copyTextToClipboard(textToCopy).then((copied) =>
            showCopyResult("markdown", copied),
          );
        }}
      />
    </>
  ) : null;

  return (
    <CourseActionMenu
      open={open}
      onOpenChange={setOpen}
      dismissOnScroll
      ariaLabel={`More actions for ${name}`}
      menuLabel={`${menuLabel} actions for ${name}`}
      className={className}
      triggerClassName="size-9"
      triggerVisualClassName="size-7"
    >
      {isNote ? (
        isOwn ? (
          <>
            {canEdit && (
              <MenuAction
                Icon={PencilSimple}
                label="Edit note"
                onClick={onEdit}
              />
            )}
            {canBookmark && onToggleBookmark && (
              <MenuAction
                Icon={BookmarkSimple}
                label={isBookmarked ? "Remove bookmark" : "Bookmark"}
                onClick={onToggleBookmark}
              />
            )}
            {canShare && shareAction}
            {copyTextAction}
            <MenuDivider />
            {canDelete && (
              <MenuAction
                Icon={Trash}
                label="Delete note"
                destructive
                onClick={onDelete}
              />
            )}
          </>
        ) : (
          <>
            {canBookmark && onToggleBookmark && (
              <MenuAction
                Icon={BookmarkSimple}
                label={isBookmarked ? "Remove bookmark" : "Bookmark"}
                onClick={onToggleBookmark}
              />
            )}
            {shareAction}
            {copyTextAction}
            <MenuAction
              Icon={Flag}
              label={`Report ${actionLabel}`}
              onClick={onReport}
            />
            {deleteOthersAction}
          </>
        )
      ) : isOwn ? (
        <>
          {canEdit && (
            <MenuAction
              Icon={PencilSimple}
              label={`Edit ${actionLabel}`}
              onClick={onEdit}
            />
          )}
          {canBookmark && onToggleBookmark && (
            <MenuAction
              Icon={BookmarkSimple}
              label={isBookmarked ? "Remove bookmark" : "Bookmark"}
              onClick={onToggleBookmark}
            />
          )}
          {canFollow && onToggleFollow && (
            <MenuAction
              Icon={BellSimple}
              label={isFollowing ? "Unfollow discussion" : "Follow discussion"}
              onClick={onToggleFollow}
            />
          )}
          {shareAction}
          {copyTextAction}
          {staffActions}
          {canLock && onToggleLock && (
            <MenuAction
              Icon={isLocked ? LockOpen : Lock}
              label={isLocked ? `Unlock ${actionLabel}` : `Lock ${actionLabel}`}
              onClick={onToggleLock}
            />
          )}
          {canAcceptAnswer && onToggleAccept && (
            <MenuAction
              Icon={CheckCircle}
              label={isAccepted ? "Unaccept answer" : "Accept as answer"}
              onClick={onToggleAccept}
            />
          )}
          <MenuDivider />
          {canDelete && (
            <MenuAction
              Icon={Trash}
              label={`Delete ${actionLabel}`}
              destructive
              onClick={onDelete}
            />
          )}
        </>
      ) : (
        <>
          {canBookmark && onToggleBookmark && (
            <MenuAction
              Icon={BookmarkSimple}
              label={isBookmarked ? "Remove bookmark" : "Bookmark"}
              onClick={onToggleBookmark}
            />
          )}
          {canFollow && onToggleFollow && (
            <MenuAction
              Icon={BellSimple}
              label={isFollowing ? "Unfollow discussion" : "Follow discussion"}
              onClick={onToggleFollow}
            />
          )}
          {shareAction}
          {copyTextAction}
          {staffActions}
          {canLock && onToggleLock && (
            <MenuAction
              Icon={isLocked ? LockOpen : Lock}
              label={isLocked ? `Unlock ${actionLabel}` : `Lock ${actionLabel}`}
              onClick={onToggleLock}
            />
          )}
          {canAcceptAnswer && onToggleAccept && (
            <MenuAction
              Icon={CheckCircle}
              label={isAccepted ? "Unaccept answer" : "Accept as answer"}
              onClick={onToggleAccept}
            />
          )}
          <MenuAction
            Icon={Flag}
            label={`Report ${actionLabel}`}
            onClick={onReport}
          />
          {deleteOthersAction}
        </>
      )}
    </CourseActionMenu>
  );
}

/** On the reply that answered the question. */
export function AcceptedAnswerBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-[color-mix(in_srgb,var(--status-live)_14%,transparent)] px-1.5 py-0.5 text-[11px] font-semibold text-(--status-live)">
      <CheckCircle size={13} weight="fill" aria-hidden="true" />
      Accepted answer
    </span>
  );
}

/** "Pin to lesson" and "Add to home page", for staff, in a post's menu. */
function ThreadStaffMenuItems({
  staff,
  kind,
}: {
  staff: ReturnType<typeof useThreadStaffActions>;
  kind: DiscussionEntryKind;
}) {
  const noun = kind === "question" ? "Q&A" : "comment";
  return (
    <>
      {staff.canPin && (
        <MenuAction
          Icon={staff.isPinned ? PushPinSlash : PushPin}
          label={staff.isPinned ? "Unpin from lesson" : `Pin ${noun} to lesson`}
          onClick={staff.togglePin}
        />
      )}
      {staff.canFeature && (
        <MenuAction
          Icon={House}
          label={
            staff.onHomePage ? "Remove from home page" : "Add to home page"
          }
          onClick={staff.toggleHomePage}
        />
      )}
    </>
  );
}

/**
 * The address that opens a lesson with one comment or question brought to
 * the top of its discussion and highlighted, the way the home page's comment
 * cards open one. It carries nothing else from the current address.
 */
export function getHighlightedCommentUrl(threadId: string | number): string {
  const url = new URL(window.location.pathname, window.location.origin);
  url.searchParams.set("thread", String(threadId));
  url.searchParams.set("focus", "comment");
  return url.toString();
}

/**
 * The address that opens a lesson with one note brought to the top of its
 * notes and highlighted, as the Discussions page opens one. An unlisted
 * note is reached only this way.
 */
export function getHighlightedNoteUrl(noteId: string | number): string {
  const url = new URL(window.location.pathname, window.location.origin);
  url.searchParams.set("noteId", String(noteId));
  return url.toString();
}

export async function shareDiscussionEntry(
  entryId: string | number,
  name: string,
  text: string,
  options?: {
    parentThreadId?: string | number;
    isNote?: boolean;
    /** Target lesson path or URL when shared from outside the lesson page. */
    url?: string;
  },
): Promise<boolean | undefined> {
  if (typeof window === "undefined") return undefined;

  // A comment, a question or a note is shared as a link straight to it,
  // through the device's own share sheet. Where there is none, or it will
  // not open (an embedded browser, most desktop Firefox) or hangs (Windows),
  // the link is copied instead.
  if (!options?.parentThreadId) {
    const link = options?.url
      ? new URL(options.url, window.location.origin).toString()
      : options?.isNote
        ? getHighlightedNoteUrl(entryId)
        : getHighlightedCommentUrl(entryId);
    if (canOpenShareSheet()) {
      try {
        await navigator.share({
          title: `${name}'s discussion entry`,
          text: text.trim() || undefined,
          url: link,
        });
        return undefined;
      } catch (error) {
        // Closing the share sheet is not a failure, and not a wish to copy.
        if (error instanceof DOMException && error.name === "AbortError") {
          return undefined;
        }
      }
    }
    return await copyTextToClipboard(link);
  }

  const url = options.url
    ? new URL(options.url, window.location.origin)
    : new URL(window.location.href);
  if (!options.url) {
    url.searchParams.set("thread", String(options.parentThreadId));
  }
  url.hash = `discussion-entry-${entryId}`;
  const shareText = text.trim();

  try {
    if (canOpenShareSheet()) {
      await navigator.share({
        title: `${name}'s discussion entry`,
        text: shareText || undefined,
        url: url.toString(),
      });
      return undefined;
    }

    return await copyTextToClipboard(
      [shareText, url.toString()].filter(Boolean).join("\n\n"),
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return undefined;
    }
    return false;
  }
}
