import {
  getClientEntityId,
  getServerEntityId,
  isClientEntityId,
} from "../services/learning-interactions/interaction-entities";
import {
  sendReply,
  useWaitingReplies,
} from "../services/learning-interactions/waiting-entries";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import type { DiscussionReactionType, LearningReply } from "@veolms/contracts";
import {
  CommentActionMenu,
  shareDiscussionEntry,
} from "../learning/CommentCard";
import { discussionCommentPath } from "../learning/discussionLinks";
import { DiscussionAvatar } from "../learning/DiscussionAvatar";
import {
  isKeptText,
  readKept,
  useAccountKey,
  writeKept,
} from "../learning/keptWriting";
import { useEditFiles, type EditFiles } from "../learning/editFiles";
import { keptReplyEdit } from "../learning/useKeptReplyEdit";
import { accountScopedStorageKey } from "../store/accountScopedStorage";
import { UndoDeleteButton } from "../learning/useUndoableDeletion";
import { ProfileLink } from "../profiles/ProfileLink";
import { ThreadReplyComposer } from "../learning/ThreadReplyComposer";
import {
  DiscussionEditor,
  preloadDiscussionEditor,
} from "../learning/discussion-editor/DiscussionEditor";
import {
  createDiscussionDraft,
  hasDiscussionDraftContent,
  type DiscussionDraft,
} from "../learning/discussion-editor/types";
import { useCurrentUser } from "../services/auth";
import {
  learningInteractionKeys,
  learningInteractionsService,
  optimisticDeletionCoordinator,
  removeFromDiscussionsWorkspaceCache,
  useCreateReply,
  useDeleteReply,
  useNoteDetails,
  useOptimisticDeletion,
  useThreadDetails,
  useThreadReplies,
  useUpdateNote,
  useUpdateReply,
  useUpdateThread,
  reconcileTopReactions,
} from "../services/learning-interactions";
import type { LocalComposerAttachment } from "../services/learning-interactions/attachment-model";
import { DiscussionWorkspaceActionMenu } from "./DiscussionWorkspaceActionMenu";
import { DiscussionLikeButton } from "./DiscussionLikeButton";
import { useDiscussionTextScale } from "./discussionTextScale";
import type { DiscussionWorkspaceCard } from "./discussions-workspace.adapter";
import { useDiscussionWorkspaceCardActions } from "./useDiscussionWorkspaceCardActions";
import { announceDiscussionPostDeleted } from "./discussionHiddenPosts";
import { useDiscussionReplyFocus } from "./discussionReplyFocus";
import { LoadError } from "../components/LoadError";
import { SidePanelHeader, useSidePanel } from "../components/SidePanel";
import { TimeAgo } from "../components/TimeAgo";
import { WaitingTime } from "../components/WaitingTime";
import { markdownToPlainText } from "../learning/discussion-editor/types";
import { discardAction, useIsWaiting } from "../services/waitingActions";
import type { OptimisticEditFields } from "../services/learning-interactions/optimistic-edit-coordinator";
import { DiscussionCourseThumbnail } from "./DiscussionCourseThumbnail";
import { AttachmentComposerPreview } from "../learning/discussion-attachments/AttachmentComposerPreview";
import { DiscussionAttachmentsList } from "../learning/discussion-attachments/DiscussionAttachmentsList";
import { DiscussionStaffActions } from "./DiscussionStaffActions";
import { CreatorHeartButton } from "../learning/CreatorHeartButton";
import { useCommentTapGestures } from "../learning/useCommentTapGestures";
import { useCapabilities } from "../services/authorization";
import { useReplyHeartMutation } from "../services/learning-interactions/thread-marks";
import { DiscussionMarkdown } from "../learning/discussion-editor/DiscussionMarkdown";
import type { NoteDocBodyProps } from "../learning/note-doc/NoteDocBody";
import { NoteDocBodyLazy } from "../learning/note-doc/NoteDocBodyLazy";
import { NoteDocEditorLazy } from "../learning/note-doc/NoteDocEditorLazy";
import { createNoteDocDraft } from "../learning/note-doc/noteDocDraft";
import { attachmentsBesidesPictures } from "../learning/note-doc/notePictures";
import { ReactionSummaryBadge } from "../learning/reactions/ReactionSummaryBadge";
import { askToDiscard } from "../shell/askFirst";
import { WhoReactedModal } from "../learning/reactions/WhoReactedModal";

/** The thread's replies as the replies query keeps them. */
type RepliesPages = InfiniteData<{ replies: LearningReply[] }>;

/** Thin lines between the panel's parts. */
const LINE = "border-[color-mix(in_srgb,var(--text)_8%,transparent)]";

// Instructors are marked beside their name; admins are not.
function RoleBadge({ role }: { role?: string }) {
  if (role !== "Instructor") return null;
  return (
    <span className="rounded-md bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide text-(--accent-ink,var(--accent)) uppercase">
      {role}
    </span>
  );
}

function KindBadge({ label }: { label: string }) {
  return (
    <span className="rounded-md bg-[color-mix(in_srgb,var(--text)_7%,transparent)] px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide text-(--muted) uppercase">
      {label}
    </span>
  );
}

function PostBody({
  content,
  label,
  size = "base",
  note,
}: {
  content: string;
  label: string;
  size?: "base" | "sm";
  /** A note written in the notes editor: drawn from its document. */
  note?: Pick<NoteDocBodyProps, "doc" | "attachments" | "headingIdPrefix">;
}) {
  const [textScale] = useDiscussionTextScale();
  // The post: marked important, as the renderer's own size (14px on phones, 15px wider)
  // otherwise wins. 15px on every screen, the size the list's comment text
  // has on a phone.
  const textClass =
    size === "base"
      ? "text-[0.9375rem]! leading-relaxed"
      : "text-[0.9375rem] leading-relaxed";
  const markdown = (
    <DiscussionMarkdown
      content={{
        format: "markdown",
        markdown: content,
        plainText: content,
      }}
      label={label}
      className={`max-w-none wrap-anywhere text-(--text) ${textClass}`}
    />
  );
  return (
    // The viewer's text size ("Aa" beside the author) scales the post as a
    // whole: text, line height and what is embedded in it, such as a link
    // preview, keep their proportions.
    <div style={textScale === 1 ? undefined : { zoom: textScale }}>
      {note ? (
        // `content` is the note's digest, shown while the reader loads.
        <NoteDocBodyLazy {...note} label={label} fallback={markdown} />
      ) : (
        markdown
      )}
    </div>
  );
}

interface PanelEditHandlers {
  saving: boolean;
  onCancel: () => void;
  onSave: (content: string, files: EditFiles) => void;
  /** A note written in the notes editor: its document and its pictures. */
  onSaveDoc: (draft: DiscussionDraft) => void;
}

const PANEL_EDIT_FRAME =
  "flex flex-col overflow-hidden rounded-xl border border-[color-mix(in_srgb,var(--accent)_60%,transparent)] bg-(--surface)";

/** Cancel and Save, under the text being edited. */
function PanelEditFooter({
  saving,
  canSave,
  onCancel,
  onSave,
}: {
  saving: boolean;
  canSave: boolean;
  onCancel: () => void;
  onSave: () => void;
}) {
  return (
    <div
      className={`flex items-center justify-end gap-1.5 border-t ${LINE} px-2 py-2`}
    >
      <button
        type="button"
        onClick={onCancel}
        disabled={saving}
        className="inline-flex h-8 items-center rounded-lg px-3 text-[0.8125rem] font-semibold text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text)"
      >
        Cancel
      </button>
      <button
        type="button"
        onClick={onSave}
        disabled={!canSave || saving}
        className="inline-flex h-8 items-center rounded-lg bg-(--accent) px-3.5 text-[0.8125rem] font-bold text-(--on-accent) transition-opacity disabled:opacity-40"
      >
        {saving ? "Saving…" : "Save"}
      </button>
    </div>
  );
}

const keptPostEdit = (postId: string) => `veolms-post-edit-${postId}`;

/**
 * The post's text in the discussion editor, in place of the text itself.
 * Escape leaves the edit, not the panel, and asks before words are lost;
 * Ctrl/⌘+Enter saves.
 */
function PanelEditForm({
  documentId,
  keptName,
  initialContent,
  label,
  saving,
  onCancel,
  onSave,
}: Omit<PanelEditHandlers, "onSaveDoc"> & {
  documentId: string;
  keptName: string;
  initialContent: string;
  label: string;
}) {
  // Kept for the tab until saved or cancelled: closing the panel, or another
  // page, does not lose it.
  const keptKey = useAccountKey(keptName);
  // Read at once: the editor takes its text only as it mounts.
  const [text, setText] = useState(
    () => readKept(keptKey, isKeptText) ?? initialContent,
  );
  const draft = createDiscussionDraft(text);
  // Back to the first words is a change too once others were sent: the page
  // can go on showing the first ones for a moment after the save.
  const sent = useRef(false);
  const { files, add, remove } = useEditFiles(keptName);
  const [fileError, setFileError] = useState<string | null>(null);
  const keep = (next: string, fileCount: number) => {
    const unchanged =
      next === initialContent && fileCount === 0 && !sent.current && !saving;
    writeKept(keptKey, unchanged ? null : next);
  };
  const change = (next: string) => {
    setText(next);
    keep(next, files.length);
  };
  const cancel = () =>
    text !== initialContent || files.length > 0
      ? askToDiscard(onCancel)
      : onCancel();
  const save = () => {
    const content = draft.markdown.trim();
    if (!hasDiscussionDraftContent(draft) || saving) return;
    if (
      content === initialContent.trim() &&
      files.length === 0 &&
      !sent.current
    )
      onCancel();
    else {
      sent.current = true;
      onSave(content, files);
    }
  };
  const onKeyDownCapture = (event: ReactKeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      save();
    }
  };

  return (
    <div onKeyDownCapture={onKeyDownCapture} className={PANEL_EDIT_FRAME}>
      <DiscussionEditor
        documentId={documentId}
        value={draft}
        label={label}
        placeholderText="Write something…"
        autoFocus
        autoGrow
        maxHeight="50dvh"
        className="min-h-24"
        mentionsEnabled
        onChange={(next) => change(next.markdown)}
        onAttachmentError={setFileError}
        onAttachmentSelected={(file) => {
          add(keptName, file);
          keep(text, files.length + 1);
        }}
      />
      <AttachmentComposerPreview
        attachments={files}
        onRemove={(id) => {
          remove(keptName, id);
          keep(text, files.length - 1);
        }}
      />
      {fileError && (
        <p role="alert" className="m-0 px-3 pb-2 text-xs text-(--danger)">
          {fileError}
        </p>
      )}
      <PanelEditFooter
        saving={saving}
        canSave={hasDiscussionDraftContent(draft)}
        onCancel={cancel}
        onSave={save}
      />
    </div>
  );
}

/**
 * A note written in the notes editor, in that editor, in place of its text:
 * the same frame and keys as `PanelEditForm`, except that a key pressed in
 * one of the toolbar's menus is the menu's. The save carries the document
 * and the pictures it draws.
 */
function PanelNoteDocEditForm({
  courseId,
  lessonId,
  initialDraft,
  label,
  saving,
  onCancel,
  onSaveDoc,
}: Pick<PanelEditHandlers, "saving" | "onCancel" | "onSaveDoc"> & {
  courseId: string;
  lessonId: string;
  initialDraft: DiscussionDraft;
  label: string;
}) {
  // The draft the edit started from; it stays the draft until the editor
  // reports a change.
  const [startDraft] = useState(initialDraft);
  const [draft, setDraft] = useState<DiscussionDraft>(startDraft);
  const [busy, setBusy] = useState(false);
  // The document as the editor first held it. A change is told from that,
  // not from the digest, which carries no colour, layout or picture swap,
  // and not from the stored note, which the editor may write a little
  // differently.
  const openedDoc = useRef<string | null>(null);
  const canSave = hasDiscussionDraftContent(draft) && !busy;
  const save = () => {
    if (!canSave || saving || !draft.noteDoc) return;
    const unchanged =
      draft === startDraft ||
      JSON.stringify(draft.noteDoc) === openedDoc.current;
    if (unchanged) onCancel();
    else onSaveDoc(draft);
  };
  // Capturing, before the editor, which takes every Escape for itself. A
  // key pressed in one of the toolbar's menus (drawn elsewhere in the page,
  // but its keys still pass through here), or one already handled, is left
  // alone: Escape in the colour menu closes the menu, not the edit.
  const onKeyDownCapture = (event: ReactKeyboardEvent) => {
    if (
      event.defaultPrevented ||
      !event.currentTarget.contains(event.target as Node)
    )
      return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      save();
    }
  };

  return (
    <div onKeyDownCapture={onKeyDownCapture} className={PANEL_EDIT_FRAME}>
      <NoteDocEditorLazy
        courseId={courseId}
        lessonId={lessonId}
        initialDraft={startDraft}
        label={label}
        autoFocus
        onChange={setDraft}
        onOpen={(opened) => {
          openedDoc.current = JSON.stringify(opened.noteDoc);
        }}
        onBusyChange={setBusy}
        onSubmitShortcut={save}
      />
      <PanelEditFooter
        saving={saving}
        canSave={canSave}
        onCancel={onCancel}
        onSave={save}
      />
    </div>
  );
}

function PanelReply({
  reply,
  highlighted,
  onLike,
  canHeart,
  onHeart,
  canEdit,
  canDelete,
  canShare,
  onEdit,
  onShare,
  onDelete,
  onReport,
  edit,
}: {
  reply: LearningReply;
  /** The reply the panel was opened for. */
  highlighted: boolean;
  onLike: (
    reply: LearningReply,
    desiredLiked?: boolean,
    reaction?: DiscussionReactionType,
  ) => void;
  /** Course staff on a public post: may give the creator's heart. */
  canHeart: boolean;
  onHeart: (reply: LearningReply, give: boolean) => void;
  canEdit: boolean;
  canDelete: boolean;
  canShare: boolean;
  onEdit: (reply: LearningReply) => void;
  onShare: (reply: LearningReply) => void | Promise<boolean | undefined>;
  onDelete: (reply: LearningReply) => void;
  onReport: (reply: LearningReply) => void;
  /** Given, the reply's text is shown in the editor to change it. */
  edit?: PanelEditHandlers;
}) {
  const [whoReactedOpen, setWhoReactedOpen] = useState(false);
  const tapGestures = useCommentTapGestures({});
  const deletion = useOptimisticDeletion("reply", reply.id, reply.id);
  const authorName = reply.author.displayName || "this user";

  if (deletion.phase === "deleting" || deletion.phase === "deleted") {
    return null;
  }

  if (deletion.pending) {
    return (
      <article
        data-deletion-pending="true"
        className="flex items-center justify-between gap-3 rounded-xl border border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-3 py-2 text-xs text-(--muted)"
      >
        <span>Reply deleted</span>
        <UndoDeleteButton
          name={authorName}
          seconds={deletion.seconds}
          onUndo={deletion.undo}
          compact
        />
      </article>
    );
  }

  return (
    <article
      data-tap-gesture=""
      style={tapGestures.style}
      onMouseDown={tapGestures.onMouseDown}
      onClick={tapGestures.onClick}
      className={`flex gap-3 rounded-xl ${
        highlighted
          ? "-mx-3 bg-[color-mix(in_srgb,var(--accent)_7%,transparent)] px-3 py-3"
          : ""
      }`}
    >
      <ProfileLink username={reply.author.username} variant="picture">
        <DiscussionAvatar
          src={reply.author.avatarUrl ?? null}
          className="size-8 shrink-0 rounded-full object-cover"
          width={32}
          height={32}
          loading="lazy"
        />
      </ProfileLink>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="relative flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <ProfileLink
              username={reply.author.username}
              variant="name"
              className="text-sm font-bold text-(--text)"
            >
              {reply.isOwn
                ? `${reply.author.displayName || "You"} (You)`
                : reply.author.displayName}
            </ProfileLink>
            <RoleBadge role={reply.author.role} />
            <WaitingTime
              clientId={getClientEntityId(reply)}
              value={reply.createdAt}
              className="text-xs text-(--muted)"
            />
          </div>
          <CommentActionMenu
            name={authorName}
            kind="reply"
            isOwn={Boolean(reply.isOwn)}
            canEdit={canEdit && !edit}
            canDelete={canDelete && !edit}
            canShare={canShare}
            textToCopy={reply.content || reply.plainText}
            onEdit={() => onEdit(reply)}
            onShare={() => onShare(reply)}
            onDelete={() => onDelete(reply)}
            onReport={() => onReport(reply)}
            className="-mt-1 -mr-1.5 shrink-0"
          />
        </div>
        {edit ? (
          <PanelEditForm
            {...edit}
            documentId={`discussions-panel-edit-reply-${reply.id}`}
            keptName={keptReplyEdit(reply.id)}
            initialContent={reply.content}
            label="Edit reply"
          />
        ) : (
          <PostBody content={reply.content} label="Reply" size="sm" />
        )}
        {!edit && reply.attachments && reply.attachments.length > 0 && (
          <DiscussionAttachmentsList attachments={reply.attachments} />
        )}
        <div className="-ml-2.5 flex items-center gap-1">
          <DiscussionLikeButton
            liked={Boolean(reply.isLiked)}
            userReaction={reply.userReaction}
            count={reply.likesCount}
            onToggle={(liked, reaction) => onLike(reply, liked, reaction)}
            noun="reply"
            iconSize={14}
          />
          {reply.likesCount > 0 && (
            <ReactionSummaryBadge
              totalCount={reply.likesCount}
              topReactions={reply.topReactions}
              onClick={() => setWhoReactedOpen(true)}
            />
          )}
          {whoReactedOpen && reply.id && (
            <WhoReactedModal
              isOpen={whoReactedOpen}
              onClose={() => setWhoReactedOpen(false)}
              targetType="reply"
              targetId={reply.id}
            />
          )}
          <CreatorHeartButton
            heart={reply.creatorHeart}
            canGive={canHeart}
            size="sm"
            onToggle={(give) => onHeart(reply, give)}
          />
        </div>
      </div>
    </article>
  );
}

/**
 * The open panel when the list beside it has nothing to show (an empty tab,
 * or filters that leave nothing): it stays open and says so, rather than
 * closing and opening again with the next tab.
 */
export function DiscussionPanelEmpty({ message }: { message: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SidePanelHeader />
      <div className="grid flex-1 place-items-center px-6 pb-14 text-center">
        <div>
          <ChatsCircle
            size={30}
            weight="duotone"
            className="mx-auto text-(--muted)"
            aria-hidden="true"
          />
          <p className="mt-3 mb-0 text-sm font-semibold text-(--text)">
            {message}
          </p>
          <p className="mt-1 mb-0 text-xs text-(--muted)">
            Pick another tab or clear a filter.
          </p>
        </div>
      </div>
    </div>
  );
}

export interface DiscussionPanelContentProps {
  card: DiscussionWorkspaceCard;
  destination: string | null;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  /** Goes to the lesson; the panel is put away first. */
  onOpenInCourse: (path: string) => void;
  onReport?: (card: DiscussionWorkspaceCard) => void;
  setNotice?: (message: string) => void;
  /** The course's thumbnail, shown small beside the course and lesson. */
  courseThumbnail?: { url?: string | null; mediaId?: string | null };
}

/**
 * What the Discussions page's panel shows, whatever holds it: a bar with the
 * way out and through the list on the left and the menu alone on the right,
 * the post in full, its replies, and the reply box.
 */
export function DiscussionPanelContent({
  card,
  destination,
  editing,
  onEditingChange,
  onOpenInCourse,
  onReport,
  setNotice,
  courseThumbnail,
}: DiscussionPanelContentProps) {
  const { variant, settled, leave } = useSidePanel();
  const queryClient = useQueryClient();
  const { data: currentUser } = useCurrentUser();
  const isNote = card.itemType === "note" || card.kind === "note";
  const isReplyCard = card.itemType === "reply";
  // A reply or mention opens the discussion it belongs to.
  const threadId = isNote
    ? undefined
    : isReplyCard
      ? (card.parentThreadId ?? undefined)
      : card.id;
  const thread = useThreadDetails(threadId);
  const note = useNoteDetails(isNote ? card.id : undefined);
  const replies = useThreadReplies(threadId);
  const createReply = useCreateReply(
    threadId,
    card.courseId && card.lessonId
      ? {
          courseId: card.courseId,
          lessonId: card.lessonId,
          codingAssignmentId: card.workspaceItem.codingAssignmentId,
        }
      : undefined,
  );
  useWaitingReplies(threadId, threadId);
  const updateThread = useUpdateThread(threadId);
  const updateReply = useUpdateReply(threadId);
  const deleteReply = useDeleteReply(threadId);
  const updateNote = useUpdateNote();
  const [editingReplyId, setEditingReplyId] = useState<string | null>(null);
  const postActions = useDiscussionWorkspaceCardActions({
    card,
    destination,
    setNotice,
  });
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [composerFocusRequest, setComposerFocusRequest] = useState(0);
  // "Reply" on the row: the box takes focus; pressed again while this is
  // open, the reply area also pulses once, softly, as a linked comment
  // under a lesson video does.
  const [replyFlash, setReplyFlash] = useState(false);
  const replyFlashTimers = useRef<number[]>([]);
  useEffect(
    () => () => replyFlashTimers.current.forEach(window.clearTimeout),
    [],
  );
  // Once the thread's request has finished, so a locked one (no reply
  // box) is known; a thread that could not be loaded still shows the box.
  const replyBoxShown =
    !isNote && Boolean(threadId) && !thread.isPending && !thread.data?.isLocked;
  useDiscussionReplyFocus(card.id, replyBoxShown, ({ pulse }) => {
    setComposerFocusRequest((request) => request + 1);
    replyFlashTimers.current.forEach(window.clearTimeout);
    if (!pulse) {
      setReplyFlash(false);
      return;
    }
    setReplyFlash(true);
    replyFlashTimers.current = [
      window.setTimeout(() => setReplyFlash(false), 450),
    ];
  });

  const kindName = isNote
    ? "Note"
    : thread.data?.kind === "question" || card.kind === "question"
      ? "Q&A"
      : "Comment";
  const kindLabel =
    kindName === "Q&A" && card.status === "solved"
      ? "Q&A · Solved"
      : kindName === "Q&A" && card.status === "answered"
        ? "Q&A · Answered"
        : kindName;
  const repliesFailed = replies.isError && !replies.data;
  // One written here keeps its first id beside the server's: the server's is
  // used as soon as there is one.
  const replyList = (
    replies.data?.pages.flatMap((page) => page.replies) ?? []
  ).map((reply) => ({ ...reply, id: getServerEntityId(reply) ?? reply.id }));
  const post = isNote ? note.data : thread.data;
  const author = thread.data?.author;
  const isOwnPost = isNote ? card.isOwn : Boolean(thread.data?.isOwn);
  const baseAuthorName = isNote
    ? card.author
    : (author?.displayName ?? card.author);
  const authorName = isOwnPost
    ? `${baseAuthorName || "You"} (You)`
    : baseAuthorName;
  const authorUsername = (
    (isNote
      ? card.authorUsername
      : (author?.username ?? card.authorUsername)) ?? ""
  ).replace(/^@+/, "");
  const postContent = post?.content ?? card.content;
  // A note written in the notes editor: drawn from its document, its
  // pictures in it rather than under it.
  const noteDoc = isNote ? (note.data?.doc ?? undefined) : undefined;
  const postAttachments = attachmentsBesidesPictures(
    post?.attachments ?? [],
    noteDoc,
  );
  const [whoReactedOpen, setWhoReactedOpen] = useState(false);

  // The editor's code is fetched while the reader reads, not when they
  // start to write.
  useEffect(() => {
    if (!isNote) preloadDiscussionEditor();
  }, [isNote]);

  // A new discussion starts at its top, and keyboard users land in the
  // panel (unless "Edit" has already put them in the editor).
  useEffect(() => {
    setEditingReplyId(null);
    scrollRef.current?.scrollTo({ top: 0 });
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }
  }, [card.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          "input, textarea, select, [contenteditable=true], .cm-editor",
        )
      )
        return;
      // Enter opens the lesson, unless a control that answers Enter itself
      // (a button, a link, a menu item) has the focus.
      if (
        event.key === "Enter" &&
        !event.repeat &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        destination &&
        !(
          target instanceof Element &&
          target.closest(
            "button, a, [role=button], [role=menuitem], [role=tab], [role=option], [role=separator]",
          )
        )
      ) {
        event.preventDefault();
        leave(() => onOpenInCourse(destination));
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [destination, leave, onOpenInCourse]);

  const refreshAfterChange = () => {
    if (threadId) {
      void queryClient.invalidateQueries({
        queryKey: learningInteractionKeys.threadReplies(threadId),
      });
    }
    // The list's row, and the lesson's own lists when next shown.
    void queryClient.invalidateQueries({
      queryKey: learningInteractionKeys.all,
      refetchType: "none",
    });
    void queryClient.invalidateQueries({
      predicate: (query) => query.queryKey[1] === "discussions-workspace",
    });
  };

  const activeEditingReplyId =
    editingReplyId ?? (editing && isReplyCard ? card.id : null);
  const isEditingPost = editing && !isReplyCard && editingReplyId === null;
  const accountKey = (name: string) =>
    accountScopedStorageKey(currentUser?.id ?? "guest", name);
  // An edit left unsaved is open again, as on the lesson page.
  const hasPost = Boolean(post);
  const replyIds = replyList.map((reply) => reply.id).join();
  useEffect(() => {
    if (editing || editingReplyId !== null) return;
    if (!isNote && !isReplyCard && hasPost) {
      if (readKept(accountKey(keptPostEdit(card.id)), isKeptText) !== null) {
        onEditingChange(true);
        return;
      }
    }
    const left = replyIds
      .split(",")
      .find(
        (id) =>
          id && readKept(accountKey(keptReplyEdit(id)), isKeptText) !== null,
      );
    if (left) setEditingReplyId(left);
    // Only when another post, its replies or the end of an edit bring it up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, currentUser?.id, hasPost, replyIds, editing, editingReplyId]);
  const editName = activeEditingReplyId
    ? keptReplyEdit(activeEditingReplyId)
    : keptPostEdit(card.id);
  const editKey = accountKey(editName);
  const { discard: discardEditFiles, takeOut: takeOutEditFiles } =
    useEditFiles(null);
  const stopEditing = () => {
    writeKept(editKey, null);
    discardEditFiles(editName);
    setEditingReplyId(null);
    if (editing) onEditingChange(false);
  };
  // The edit on screen, null once the panel has gone.
  const openEditRef = useRef<string | null>(null);
  useEffect(() => {
    openEditRef.current = editKey;
    return () => {
      openEditRef.current = null;
    };
  }, [editKey]);
  // Awaited, not given to `mutate` as callbacks: those are dropped when the
  // panel is closed before the answer.
  const saveEdit = async (
    saving: Promise<unknown>,
    sentFiles: EditFiles = [],
  ) => {
    const submitted = readKept(editKey, isKeptText);
    try {
      await saving;
      // Words typed and files added since then are not saved yet: they stay.
      const moreFiles = takeOutEditFiles(editName, sentFiles);
      if (!moreFiles && readKept(editKey, isKeptText) === submitted) {
        if (openEditRef.current === editKey) stopEditing();
        else writeKept(editKey, null);
      }
      setNotice?.("Changes saved");
      if (threadId) {
        void queryClient.invalidateQueries({
          queryKey: learningInteractionKeys.threadDetails(threadId),
        });
      }
      if (isNote) {
        void queryClient.invalidateQueries({
          queryKey: learningInteractionKeys.noteDetails(card.id),
        });
      }
      refreshAfterChange();
    } catch {
      setNotice?.("Couldn't save your changes");
    }
  };
  // A note's words show at once, in place of the editor.
  const saveNote = (
    draft: Pick<OptimisticEditFields, "doc" | "attachments"> & {
      content: string;
      plainText: string;
    },
    files?: Pick<
      Parameters<typeof updateNote.mutateAsync>[0],
      "__uploadContext"
    > & { __localAttachments: EditFiles },
  ) => {
    const otherVersionId = crypto.randomUUID();
    const saving = updateNote.mutateAsync({
      noteId: card.id,
      payload: {
        ...(draft.doc ? { doc: draft.doc } : { content: draft.content }),
        otherVersionId,
      },
      __optimistic: {
        clientId: card.id,
        serverId: card.id,
        baseline: {
          content: note.data?.content ?? card.content,
          plainText: note.data?.plainText ?? card.content,
          ...(draft.doc
            ? {
                doc: note.data?.doc ?? null,
                attachments: [...(note.data?.attachments ?? [])],
              }
            : null),
        },
        optimistic: draft,
      },
      ...files,
    });
    // Refused with the editor still open: the words are there.
    saving.catch(() => {
      if (isEditingPostRef.current) void discardAction(otherVersionId);
    });
    return saveEdit(saving, files?.__localAttachments);
  };
  const isEditingPostRef = useRef(isEditingPost);
  useEffect(() => {
    isEditingPostRef.current = isEditingPost;
  }, [isEditingPost]);
  const isNoteWaiting = useIsWaiting(isNote ? card.id : undefined);
  const { isPending: isNoteSaving, submittedAt: noteSentAt } = updateNote;
  // Kept on the device: nothing is left to do in the editor.
  useEffect(() => {
    if (isNoteWaiting && isNoteSaving) stopEditing();
    // Only when a change starts to wait.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNoteWaiting, isNoteSaving, noteSentAt]);
  const editHandlers: PanelEditHandlers = {
    saving:
      updateThread.isPending || updateReply.isPending || updateNote.isPending,
    onCancel: stopEditing,
    onSave: (content, files) => {
      const edit = {
        payload: { content },
        __localAttachments: files,
        __uploadContext: {
          courseId: card.courseId ?? "",
          lessonId: card.lessonId ?? "",
          codingAssignmentId: card.workspaceItem.codingAssignmentId,
        },
      };
      if (activeEditingReplyId) {
        void saveEdit(
          updateReply.mutateAsync({ replyId: activeEditingReplyId, ...edit }),
          files,
        );
      } else if (isNote) {
        void saveNote(
          { content, plainText: markdownToPlainText(content) },
          { __localAttachments: files, __uploadContext: edit.__uploadContext },
        );
      } else {
        void saveEdit(updateThread.mutateAsync(edit), files);
      }
    },
    // The note's pictures go with its document, so one pasted in the edit
    // shows as soon as it is saved, not after the next fetch.
    onSaveDoc: (draft) => {
      const doc = draft.noteDoc;
      if (!doc) return;
      void saveNote({
        content: draft.markdown,
        plainText: draft.plainText,
        doc,
        attachments: [...(draft.noteAttachments ?? [])],
      });
    },
  };

  // Hearts go on replies anyone can see: under a public post, given by
  // someone who moderates discussions.
  const moderatesDiscussions = useCapabilities({
    enabled: Boolean(currentUser),
  }).canOnCourse("discussion.moderate", null);
  const canHeartReplies =
    moderatesDiscussions &&
    Boolean(card.courseId) &&
    thread.data?.visibility === "public";
  // The discussion is open: a double tap likes, a triple tap does nothing more.
  const postGestures = useCommentTapGestures({});
  const replyHeart = useReplyHeartMutation({
    onError: (error) =>
      setNotice?.(error.message || "That change could not be saved."),
  });
  const heartReply = (reply: LearningReply, give: boolean) => {
    if (!threadId || !card.courseId) return;
    replyHeart.mutate({
      reply: {
        id: reply.id,
        threadId,
        courseId: card.courseId,
        creatorHeart: reply.creatorHeart,
      },
      give,
    });
  };

  // The count changes at once; the server's answer then refreshes it, and
  // a failure puts it back.
  const likeReply = (
    reply: LearningReply,
    desiredLiked?: boolean,
    reaction?: DiscussionReactionType,
  ) => {
    if (!threadId) return;
    if (isClientEntityId(reply.id)) {
      setNotice?.("You can like this once it is posted.");
      return;
    }
    const repliesKey = learningInteractionKeys.threadReplies(threadId);
    const nextLiked =
      desiredLiked !== undefined ? desiredLiked : !reply.isLiked;
    const nextReaction = nextLiked
      ? (reaction ?? reply.userReaction ?? "like")
      : null;
    const before = queryClient.getQueriesData<RepliesPages>({
      queryKey: repliesKey,
    });
    queryClient.setQueriesData<RepliesPages>(
      { queryKey: repliesKey },
      (data) =>
        data
          ? {
              ...data,
              pages: data.pages.map((page) => ({
                ...page,
                replies: page.replies.map((item) => {
                  if (item.id !== reply.id) return item;
                  const nextLikesCount = Math.max(
                    0,
                    item.likesCount +
                      (nextLiked ? (reply.isLiked ? 0 : 1) : -1),
                  );
                  const nextTop = reconcileTopReactions(
                    item.topReactions,
                    reply.userReaction ?? (reply.isLiked ? "like" : null),
                    nextReaction,
                    nextLikesCount,
                  );
                  return {
                    ...item,
                    isLiked: nextLiked,
                    userReaction: nextReaction,
                    likesCount: nextLikesCount,
                    topReactions: nextTop,
                  };
                }),
              })),
            }
          : data,
    );
    void learningInteractionsService
      .toggleLike({
        targetType: "reply",
        targetId: reply.id,
        reaction: nextLiked ? (reaction ?? "like") : null,
        desiredLiked: nextLiked,
      })
      .then(refreshAfterChange)
      .catch(() => {
        for (const [key, data] of before) queryClient.setQueryData(key, data);
        setNotice?.("Couldn't update like");
      });
  };

  const submitReply = (
    draft: DiscussionDraft,
    attachments?: LocalComposerAttachment[],
    onCreateFailure?: (postId: string) => void,
  ): boolean => {
    if (!threadId) return false;
    sendReply({
      queryClient,
      send: async (reply) => {
        const sent = await createReply.mutateAsync(reply);
        refreshAfterChange();
        return sent;
      },
      parentClientId: threadId,
      parentServerId: threadId,
      content: draft.markdown || draft.plainText.trim(),
      attachments: attachments ?? [],
      onCreateFailure,
      onFailure: () =>
        setNotice?.("Couldn't post your reply. Please try again."),
    });
    // The new reply is at the end of the list.
    requestAnimationFrame(() =>
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: "smooth",
      }),
    );
    return true;
  };

  const firstName = (authorName ?? "").split(" ")[0] || "them";
  const canReply = !isNote && Boolean(threadId);
  const isLocked = Boolean(thread.data?.isLocked);

  const actionMenu = (
    <DiscussionWorkspaceActionMenu
      card={card}
      destination={destination}
      textSize
      setNotice={setNotice}
      onEdit={() => onEditingChange(true)}
      onReport={onReport}
    />
  );
  const hasLessonInfo = Boolean(card.course || card.lesson);
  const lessonPressRef = useRef<{ x: number; y: number } | null>(null);
  // The course and lesson are the way to the lesson (Enter does the same);
  // there is no separate button for it.
  const renderLessonLink = (className: string) => {
    if (!hasLessonInfo) return null;
    const lessonInfo = (
      <>
        {/* The course's picture first (none when it has none), then the
            course and lesson, and the play mark at the end: the row opens
            the lesson. */}
        <DiscussionCourseThumbnail
          thumbnail={courseThumbnail}
          className="aspect-video h-9 w-auto shrink-0 rounded-md object-cover"
        />
        <div className="min-w-0 flex-1">
          {card.course && (
            <p className="m-0 truncate text-xs font-semibold text-(--muted)">
              {card.course}
            </p>
          )}
          {card.lesson && (
            <p className="m-0 truncate text-sm font-semibold text-(--text)">
              {card.lesson}
            </p>
          )}
        </div>
      </>
    );
    return destination ? (
      <a
        href={destination}
        // A drag here moves the sheet (or nothing), not the link itself.
        draggable={false}
        aria-keyshortcuts="Enter"
        title="Open lesson (Enter)"
        onPointerDown={(event) => {
          lessonPressRef.current = { x: event.clientX, y: event.clientY };
        }}
        onClick={(event) => {
          event.preventDefault();
          // The end of a drag of the sheet is not a press of the link.
          const press = lessonPressRef.current;
          lessonPressRef.current = null;
          if (
            press &&
            Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6
          )
            return;
          leave(() => onOpenInCourse(destination));
        }}
        className={`@container flex items-center gap-3 px-5 py-3 no-underline transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--accent) ${className}`}
      >
        {lessonInfo}
      </a>
    ) : (
      <div
        className={`@container flex items-center gap-3 px-5 py-3 ${className}`}
      >
        {lessonInfo}
      </div>
    );
  };

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none"
    >
      <SidePanelHeader title={kindName} />

      <div
        ref={scrollRef}
        // pan-y: a sideways swipe on a phone moves through the list.
        className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain"
      >
        {renderLessonLink(`border-b ${LINE} hover:bg-(--hover)`)}

        <article
          className="px-5 pt-5 pb-4"
          data-tap-gesture=""
          style={postGestures.style}
          onMouseDown={postGestures.onMouseDown}
          onClick={postGestures.onClick}
        >
          <div className="flex items-center gap-3">
            <ProfileLink username={authorUsername || null} variant="picture">
              <DiscussionAvatar
                src={
                  (isNote ? card.avatar : author?.avatarUrl) ||
                  card.avatar ||
                  null
                }
                className="size-10 shrink-0 rounded-full object-cover"
                width={40}
                height={40}
              />
            </ProfileLink>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <ProfileLink
                  username={authorUsername || null}
                  variant="name"
                  className="text-[0.9375rem] font-bold text-(--text)"
                >
                  {authorName}
                </ProfileLink>
                <RoleBadge role={author?.role} />
                <KindBadge label={kindLabel} />
              </div>
              {post ? (
                <WaitingTime
                  clientId={isNote ? card.id : undefined}
                  value={post.createdAt}
                  className="text-xs text-(--muted)"
                />
              ) : (
                <TimeAgo
                  value={card.activityAt}
                  label={card.activity}
                  className="text-xs text-(--muted)"
                />
              )}
            </div>
            {/* On the post it is for, not in the panel's own bar. */}
            <div className="-mr-2 shrink-0 self-start">{actionMenu}</div>
          </div>

          {post?.title && (
            <h2 className="mt-4 mb-0 text-lg leading-snug font-bold text-(--text)">
              {post.title}
            </h2>
          )}
          <div className="mt-3">
            {isEditingPost &&
            noteDoc &&
            note.data?.lessonId &&
            card.courseId ? (
              <PanelNoteDocEditForm
                key={card.id}
                saving={editHandlers.saving}
                onCancel={editHandlers.onCancel}
                onSaveDoc={editHandlers.onSaveDoc}
                courseId={card.courseId}
                lessonId={note.data.lessonId}
                initialDraft={createNoteDocDraft(
                  noteDoc,
                  note.data.attachments ?? [],
                )}
                label="Edit note"
              />
            ) : isEditingPost && isNote && note.isLoading ? (
              // Which editor a note opens in is known once its details are
              // here; the Markdown box opened meanwhile would be swapped out,
              // and what was typed in it lost.
              <p role="status" className="m-0 text-sm text-(--muted)">
                Opening the note…
              </p>
            ) : isEditingPost ? (
              <PanelEditForm
                key={card.id}
                {...editHandlers}
                documentId={`discussions-panel-edit-${card.id}`}
                keptName={keptPostEdit(card.id)}
                initialContent={postContent}
                label={`Edit ${kindName === "Q&A" ? "question" : kindName.toLowerCase()}`}
              />
            ) : (
              <PostBody
                content={postContent}
                label={kindName}
                note={
                  noteDoc
                    ? {
                        doc: noteDoc,
                        attachments: note.data?.attachments ?? [],
                        headingIdPrefix: `workspace-note-${card.id}-`,
                      }
                    : undefined
                }
              />
            )}
            {/* The images and files posted with it, as under the video. */}
            {!isEditingPost && postAttachments.length > 0 && (
              <DiscussionAttachmentsList
                attachments={postAttachments}
                className="mt-3"
              />
            )}
          </div>

          {!isReplyCard && postActions.canLike && (
            <div className="mt-3 -ml-2.5 flex flex-wrap items-center gap-1">
              <DiscussionLikeButton
                liked={Boolean(card.isLiked)}
                userReaction={card.userReaction}
                count={card.likes}
                onToggle={postActions.like}
              />
              {card.likes > 0 && (
                <ReactionSummaryBadge
                  totalCount={card.likes}
                  topReactions={card.topReactions}
                  onClick={() => setWhoReactedOpen(true)}
                />
              )}
              {whoReactedOpen && card.id && (
                <WhoReactedModal
                  isOpen={whoReactedOpen}
                  onClose={() => setWhoReactedOpen(false)}
                  targetType={isNote ? "note" : "thread"}
                  targetId={card.id}
                />
              )}
              <DiscussionStaffActions card={card} staff={postActions.staff} />
            </div>
          )}
        </article>

        {!isNote && (
          <section
            aria-label="Replies"
            className={`border-t ${LINE} px-5 pt-4 pb-6`}
          >
            <h3 className="m-0 mb-4 text-xs font-bold tracking-wider text-(--muted) uppercase">
              {replies.isLoading
                ? "Replies"
                : replyList.length === 0
                  ? "Replies"
                  : `${replyList.length} ${replyList.length === 1 ? "reply" : "replies"}`}
            </h3>
            {repliesFailed ? (
              <LoadError
                subject="the replies"
                message="They are safe. Check your connection and try again."
                onRetry={() => void replies.refetch()}
              />
            ) : null}
            {!replies.isLoading && !repliesFailed && replyList.length === 0 && (
              <p className="m-0 text-sm text-(--muted)">
                No replies yet.
                {canReply &&
                  !isLocked &&
                  !isOwnPost &&
                  ` Be the first to reply to ${firstName}.`}
              </p>
            )}
            <div className="flex flex-col gap-5">
              {replyList.map((reply) => {
                const replySaved =
                  Boolean(reply.id) && !isClientEntityId(reply.id);
                const replyShareUrl =
                  replySaved && threadId && card.courseId
                    ? discussionCommentPath({
                        courseId: card.courseId,
                        lessonId: card.lessonId,
                        threadId,
                        replyId: reply.id,
                        codingAssignmentId:
                          card.workspaceItem.codingAssignmentId,
                        courseSlug: card.workspaceItem.courseSlug,
                      })
                    : undefined;
                return (
                  <PanelReply
                    // Not the server's id: an open menu would close as it comes.
                    key={getClientEntityId(reply)}
                    reply={reply}
                    highlighted={isReplyCard && reply.id === card.id}
                    onLike={likeReply}
                    canHeart={canHeartReplies}
                    onHeart={heartReply}
                    canEdit={!isLocked && replySaved}
                    canDelete={replySaved}
                    canShare={Boolean(replyShareUrl)}
                    onEdit={(targetReply) => {
                      if (editing && !isReplyCard) onEditingChange(false);
                      setEditingReplyId(targetReply.id);
                    }}
                    onShare={(targetReply) =>
                      replyShareUrl && threadId
                        ? shareDiscussionEntry(
                            targetReply.id,
                            targetReply.author.displayName || "User",
                            targetReply.content || targetReply.plainText,
                            { parentThreadId: threadId, url: replyShareUrl },
                          )
                        : undefined
                    }
                    onDelete={(targetReply) => {
                      optimisticDeletionCoordinator.begin({
                        kind: "reply",
                        clientId: targetReply.id,
                        serverId: targetReply.id,
                        parentClientId: threadId,
                        parentServerId: threadId,
                        parentRepliesCount: thread.data?.repliesCount,
                        queryClient,
                        commit: async () => {
                          await deleteReply.mutateAsync(targetReply.id);
                          removeFromDiscussionsWorkspaceCache(queryClient, {
                            itemType: "reply",
                            id: targetReply.id,
                          });
                          announceDiscussionPostDeleted(targetReply.id);
                          refreshAfterChange();
                        },
                        onBegin: () => {
                          if (activeEditingReplyId === targetReply.id) {
                            stopEditing();
                          }
                        },
                        onFailure: () => {
                          setNotice?.("Couldn't delete reply");
                        },
                      });
                    }}
                    onReport={(targetReply) => {
                      onReport?.({
                        ...card,
                        id: targetReply.id,
                        itemType: "reply",
                        parentThreadId: threadId ?? card.id,
                        author:
                          targetReply.author.displayName ||
                          targetReply.author.username ||
                          "",
                        authorUsername: targetReply.author.username || "",
                        isOwn: Boolean(targetReply.isOwn),
                      });
                    }}
                    edit={
                      activeEditingReplyId === reply.id
                        ? editHandlers
                        : undefined
                    }
                  />
                );
              })}
              {replies.hasNextPage && (
                <button
                  type="button"
                  onClick={() => void replies.fetchNextPage()}
                  disabled={replies.isFetchingNextPage}
                  className="self-start rounded-lg px-2.5 py-1.5 text-sm font-semibold text-(--accent-ink,var(--accent)) hover:bg-(--hover)"
                >
                  {replies.isFetchingNextPage
                    ? "Loading…"
                    : "Show more replies"}
                </button>
              )}
            </div>
          </section>
        )}
      </div>

      {canReply && threadId && (
        <div
          // The flash is a tinted layer over the whole area below the
          // line, the box and its toolbar alike, so their own colours stay.
          className={`relative shrink-0 border-t ${LINE} after:pointer-events-none after:absolute after:inset-0 after:z-10 after:bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] after:transition-opacity after:ease-out after:content-[""] ${
            replyFlash
              ? "after:opacity-100 after:duration-200"
              : "after:opacity-0 after:duration-700"
          } ${variant === "phone" ? "pb-3" : ""}`}
        >
          {isLocked ? (
            <p className="m-0 flex items-center justify-center gap-2 px-4 py-4 text-xs font-semibold text-(--muted)">
              <LockSimple size={15} weight="bold" aria-hidden="true" />
              Replies are turned off for this discussion.
            </p>
          ) : (
            <ThreadReplyComposer
              key={threadId}
              entry={{ id: threadId, name: firstName }}
              currentUser={{
                name: currentUser?.displayName ?? "",
                avatar: currentUser?.avatarDataUrl ?? "",
              }}
              focusRequest={composerFocusRequest}
              editorReady={settled}
              onRequestFocus={() =>
                setComposerFocusRequest((request) => request + 1)
              }
              // Once only: asked for again at each drawing of the panel, the
              // focus would leave an edit being typed.
              onFocusHandled={() => setComposerFocusRequest(0)}
              onSubmit={submitReply}
              courseId={card.courseId || undefined}
              className="grid grid-rows-[auto_auto] overflow-hidden bg-(--surface) transition-colors duration-150 focus-within:bg-[color-mix(in_srgb,var(--surface)_92%,var(--canvas))]"
            />
          )}
        </div>
      )}
    </div>
  );
}
