import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PaperPlaneTiltIcon as PaperPlaneTilt } from "@phosphor-icons/react/PaperPlaneTilt";
import {
  revokeLocalAttachmentPreview,
  type LocalComposerAttachment,
} from "../services/learning-interactions/attachment-model";
import type { Comment } from "./CommentCard";
import { CommentFormattingToolbar } from "./CommentFormattingToolbar";
import { DiscussionAvatar } from "./DiscussionAvatar";
import { AttachmentComposerPreview } from "./discussion-attachments";
import {
  isKeptText,
  readKept,
  subscribeKept,
  useAccountKey,
  writeKept,
} from "./keptWriting";
import type { DiscussionFormattingState } from "./discussion-editor/commands";
import {
  DiscussionEditor,
  type DiscussionEditorController,
} from "./discussion-editor/DiscussionEditor";
import {
  createDiscussionDraft,
  hasDiscussionDraftContent,
  type DiscussionDraft,
} from "./discussion-editor/types";

/**
 * Replies on their way. Their box opened again meanwhile starts empty, so
 * nothing is offered to send a second time.
 */
const sendingReplies = new Set<string>();

const keptReply = (key: string) =>
  sendingReplies.has(key) ? null : readKept(key, isKeptText);

/**
 * What is left to send of `written` now that `sent` has arrived: the words
 * added after it, or all of it when the sent ones were changed.
 */
const stillUnsent = (written: string, sent: string) => {
  if (written === sent) return "";
  const added = written.startsWith(sent) ? written.slice(sent.length) : "";
  return /^\s/u.test(added) ? added.trimStart() : written;
};

const REPLY_PLACEHOLDER_TEXT = "Write a reply…";

const EMPTY_FORMATTING_STATE: DiscussionFormattingState = {
  bold: false,
  italic: false,
  highlight: false,
  link: false,
  code: false,
  codeBlock: false,
  canUndo: false,
  canRedo: false,
  linkUrl: "",
};

/** The box the lesson's thread panel draws the composer in. */
export const THREAD_REPLY_COMPOSER_CLASSES =
  "-mx-4 -mb-4 mt-0 grid shrink-0 grid-rows-[auto_auto] overflow-hidden rounded-t-xl bg-[color-mix(in_srgb,var(--surface)_72%,transparent)] transition-colors duration-150 focus-within:bg-[color-mix(in_srgb,var(--surface)_90%,var(--canvas))] sm:mx-0 sm:mb-0 sm:rounded-xl";

/**
 * The reply box of a discussion thread: the Markdown editor with its
 * formatting toolbar, attachments and a send button. Used by the lesson's
 * thread panel and the Discussions page's panel.
 */
export function ThreadReplyComposer({
  entry,
  currentUser,
  focusRequest,
  editorReady,
  onRequestFocus,
  onFocusHandled,
  onSubmit,
  courseId,
  onGuestIntent,
  className = THREAD_REPLY_COMPOSER_CLASSES,
}: {
  /** The post replied to: what the composer is reset and labelled by. */
  entry: Pick<Comment, "id" | "clientId" | "serverId" | "name">;
  currentUser?: { name: string; avatar: string };
  focusRequest: number;
  editorReady: boolean;
  onRequestFocus: () => void;
  onFocusHandled: (entryId: string | number, requestId: number) => void;
  onSubmit: (
    draft: DiscussionDraft,
    attachments?: LocalComposerAttachment[],
    /** `postId`: the post's server id, which it may have got meanwhile. */
    onCreateFailure?: (postId: string) => void,
  ) => Promise<boolean> | boolean;
  courseId?: string;
  /** Set for a viewer who may not reply: the box is shown, and reaching
   * for it calls this (the login pop-up) instead of opening the editor. */
  onGuestIntent?: () => void;
  /** The box around editor and toolbar; the thread panel's by default. */
  className?: string;
}) {
  const [composerKey, setComposerKey] = useState(0);
  // The reply is kept per post for the tab, so closing the panel or opening
  // another lesson does not lose it.
  const entryKey = entry.clientId ?? entry.id;
  const keyBase = useAccountKey("veolms-reply-draft-");
  const storageKey = `${keyBase}${entry.serverId ?? entryKey}`;
  // Where a reply waits that was written before the post had its server id.
  const earlyKey = `${keyBase}${entryKey}`;
  // A refused reply waits here while another one is in the box.
  const waitingKey = `${storageKey}-waiting`;
  const keptDraft = () =>
    createDiscussionDraft(
      keptReply(storageKey) ??
        keptReply(earlyKey) ??
        keptReply(waitingKey) ??
        "",
    );
  // One reply box: this post, for this account. The post's server id may
  // still arrive while a reply is being written.
  const draftOwner = useAccountKey(String(entryKey));
  const [draft, setDraft] = useState<DiscussionDraft>(keptDraft);
  // Swapped while rendering: the editor for another post reads its text as
  // it mounts.
  const [shownOwner, setShownOwner] = useState(draftOwner);
  // The editor reads its text only when it mounts, so text put in from here
  // (a kept reply, a failed post) is shown by giving it a fresh identity.
  const [draftRestoreToken, setDraftRestoreToken] = useState(0);
  if (shownOwner !== draftOwner) {
    setShownOwner(draftOwner);
    setDraft(keptDraft());
    setDraftRestoreToken((current) => current + 1);
  }
  const draftRef = useRef(draft);
  const draftOwnerRef = useRef(draftOwner);
  const isMountedRef = useRef(false);
  const [replyAttachments, setReplyAttachments] = useState<
    LocalComposerAttachment[]
  >([]);
  const replyAttachmentsRef = useRef(replyAttachments);
  const [editorController, setEditorController] =
    useState<DiscussionEditorController | null>(null);
  const [formattingState, setFormattingState] =
    useState<DiscussionFormattingState>(EMPTY_FORMATTING_STATE);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  // The editor is the heaviest part of the panel. Its place is held by a
  // look-alike until the panel has stopped sliding in, or until the reader
  // goes to write, whichever comes first. The look-alike takes the typing
  // until the editor stands there; this is its cursor once it was used.
  const lookAlikeCursorRef = useRef<number | null>(null);
  const [editorMounted, setEditorMounted] = useState(
    editorReady && !onGuestIntent,
  );
  if (editorReady && !editorMounted && !onGuestIntent) setEditorMounted(true);
  const openEditor = () => {
    if (onGuestIntent) {
      onGuestIntent();
      return;
    }
    setEditorMounted(true);
    onRequestFocus();
  };

  useEffect(() => {
    replyAttachmentsRef.current = replyAttachments;
  }, [replyAttachments]);

  useEffect(() => {
    draftRef.current = draft;
    writeKept(storageKey, draft.markdown || null);
    if (earlyKey !== storageKey) writeKept(earlyKey, null);
    // In the box now: it waits no more.
    if (draft.markdown && draft.markdown === keptReply(waitingKey))
      writeKept(waitingKey, null);
  }, [storageKey, earlyKey, waitingKey, draft]);

  useEffect(() => {
    draftOwnerRef.current = draftOwner;
  }, [draftOwner]);

  // A reply refused after its box had gone comes back to this one while
  // nothing is written here and no file is chosen for another reply.
  useEffect(
    () =>
      subscribeKept(() => {
        const returned = keptReply(storageKey);
        if (!returned || hasDiscussionDraftContent(draftRef.current)) return;
        if (replyAttachmentsRef.current.length > 0) {
          // Taken from the box first: each write calls this listener again.
          writeKept(storageKey, null);
          writeKept(waitingKey, returned);
          return;
        }
        draftRef.current = createDiscussionDraft(returned);
        setDraft(draftRef.current);
        setDraftRestoreToken((current) => current + 1);
      }),
    [storageKey, waitingKey],
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(
    () => () => {
      replyAttachmentsRef.current.forEach(revokeLocalAttachmentPreview);
    },
    [],
  );

  useEffect(() => {
    setReplyAttachments((current) => {
      current.forEach(revokeLocalAttachmentPreview);
      return [];
    });
    setSubmitError("");
  }, [draftOwner]);

  // The editor gets the words, the cursor and the focus in the same step that
  // takes the look-alike away: left without a focused field for a moment, the
  // sheet around it takes the focus for itself, and the next keys are lost.
  useLayoutEffect(() => {
    const cursor = lookAlikeCursorRef.current;
    if (!editorController || cursor === null) return;
    lookAlikeCursorRef.current = null;
    // Letters typed after the editor had read its text.
    if (editorController.getMarkdown() !== draft.markdown)
      editorController.insertMarkdown(draft.markdown, {
        from: 0,
        to: Infinity,
      });
    editorController.insertMarkdown("", { from: cursor, to: cursor });
  }, [editorController, draft.markdown]);
  useLayoutEffect(() => {
    if (!editorController || focusRequest <= 0) return;
    editorController.focus();
    onFocusHandled(entry.id, focusRequest);
  }, [editorController, entry.id, focusRequest, onFocusHandled]);

  const isPendingSubmission = isSubmitting;
  const canSubmit = hasDiscussionDraftContent(draft) && !isPendingSubmission;

  const submit = async () => {
    if (!canSubmit || isPendingSubmission) return;
    setIsSubmitting(true);
    setSubmitError("");
    const submittedDraft = draft;
    const submittedAttachments = replyAttachments;
    // A refused reply is kept again, unless something newer is.
    const keepAgain = (key = storageKey) => {
      sendingReplies.delete(storageKey);
      const newer = readKept(key, isKeptText);
      if (newer === null) writeKept(key, submittedDraft.markdown || null);
      else if (newer !== submittedDraft.markdown)
        writeKept(`${key}-waiting`, submittedDraft.markdown);
    };
    const stillHere = () =>
      isMountedRef.current && draftOwnerRef.current === draftOwner;
    sendingReplies.add(storageKey);
    // A reply that failed to post used to leave only a toast: the composer
    // had already been emptied, so the text was gone. Put it back, but only
    // into this thread's composer and only while it is still empty, so it
    // never replaces newer input.
    const restoreSubmittedReply = (postId: string) => {
      restoreInThisBox();
      // Also kept: the box may be about to go to another account.
      keepAgain(`${keyBase}${postId}`);
    };
    const restoreInThisBox = () => {
      if (
        !stillHere() ||
        hasDiscussionDraftContent(draftRef.current) ||
        replyAttachmentsRef.current.length > 0
      ) {
        return;
      }

      // The failed creation already released these previews, so a restored
      // image or video needs a new one.
      const restoredAttachments = submittedAttachments.map((attachment) =>
        attachment.localPreviewUrl
          ? {
              ...attachment,
              localPreviewUrl: URL.createObjectURL(attachment.file),
            }
          : attachment,
      );
      draftRef.current = submittedDraft;
      replyAttachmentsRef.current = restoredAttachments;
      setDraft(submittedDraft);
      setReplyAttachments(restoredAttachments);
      setDraftRestoreToken((current) => current + 1);
    };
    try {
      const success = await onSubmit(
        draft,
        replyAttachments,
        restoreSubmittedReply,
      );
      if (!success) {
        keepAgain();
        if (stillHere())
          setSubmitError("Couldn't post your reply. Please try again.");
        return;
      }
      sendingReplies.delete(storageKey);
      const kept = readKept(storageKey, isKeptText) ?? "";
      const keptRest = stillUnsent(kept, submittedDraft.markdown);
      if (keptRest !== kept) writeKept(storageKey, keptRest || null);
      if (stillHere()) {
        // Words and files added while it was on its way stay. Without any,
        // one refused while this one was written comes next.
        const newFiles = replyAttachmentsRef.current.filter(
          (file) => !submittedAttachments.includes(file),
        );
        const next =
          stillUnsent(draftRef.current.markdown, submittedDraft.markdown) ||
          (newFiles.length === 0 ? keptReply(waitingKey) : null);
        setDraft(createDiscussionDraft(next ?? ""));
        setReplyAttachments(newFiles);
        if (next) setDraftRestoreToken((current) => current + 1);
        else setComposerKey((k) => k + 1);
        setSubmitError("");
      }
    } catch {
      keepAgain();
      if (stillHere())
        setSubmitError("Couldn't post your reply. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleControllerChange = (
    controller: DiscussionEditorController | null,
  ) => {
    // Not taken back while one editor makes way for another: the look-alike
    // only stands in for the first.
    if (controller) setEditorController(controller);
  };

  const composerAvatar = currentUser?.avatar || "";

  // Sized and set like the empty editor (its measures and its font variable
  // are in `atomic-editor.css`), so nothing moves or changes face when the
  // editor takes its place. It turns into the editor as soon as it is clicked
  // or tabbed into.
  const editorPlaceholder = (
    <textarea
      // Read as it goes, while still on the page: once taken off, it can give
      // the cursor from before the last letter.
      ref={(lookAlike) => () => {
        if (lookAlike && lookAlikeCursorRef.current !== null)
          lookAlikeCursorRef.current = lookAlike.selectionEnd;
      }}
      rows={1}
      readOnly={Boolean(onGuestIntent)}
      data-thread-reply-editor-placeholder
      aria-label={`Reply to ${entry.name}`}
      placeholder={REPLY_PLACEHOLDER_TEXT}
      value={draft.markdown}
      onChange={(event) => setDraft(createDiscussionDraft(event.target.value))}
      onClick={openEditor}
      onFocus={(event) => {
        if (onGuestIntent) return;
        lookAlikeCursorRef.current = event.currentTarget.selectionEnd;
        openEditor();
      }}
      className="block max-h-53 min-h-11 w-full resize-none border-0 bg-transparent px-4 py-2.5 font-(family-name:--app-font-family) text-[0.9375rem] leading-[1.6] text-(--text) outline-none [scrollbar-width:none] field-sizing-content placeholder:text-(--muted) placeholder:opacity-100"
    />
  );

  return (
    <div
      data-thread-reply-composer
      data-unsaved-writing={
        (!onGuestIntent &&
          (hasDiscussionDraftContent(draft) || replyAttachments.length > 0)) ||
        undefined
      }
      className={className}
    >
      {/* Both in one place: the look-alike stays until the editor is ready. */}
      <div className="grid *:col-start-1 *:row-start-1 *:min-w-0">
        {editorMounted && (
          <div className={editorController ? undefined : "invisible"}>
            <DiscussionEditor
              documentId={
                draftRestoreToken === 0
                  ? `thread-reply-${entry.id}`
                  : `thread-reply-${entry.id}-restored-${draftRestoreToken}`
              }
              resetToken={composerKey}
              value={draft}
              label={`Reply to ${entry.name}`}
              placeholderText={REPLY_PLACEHOLDER_TEXT}
              autoGrow
              courseId={courseId}
              mentionsEnabled={true}
              onChange={setDraft}
              onControllerChange={handleControllerChange}
              onFormattingStateChange={setFormattingState}
              onAttachmentError={(message) => setSubmitError(message ?? "")}
              onAttachmentSelected={(attachment) => {
                setReplyAttachments((prev) => [...prev, attachment]);
              }}
              // Enter posts the reply (Shift+Enter for a new line), as in the
              // lesson's comment box.
              onSubmitShortcut={() => void submit()}
            />
          </div>
        )}
        {!editorController && editorPlaceholder}
      </div>
      <AttachmentComposerPreview
        attachments={replyAttachments}
        onRemove={(id) => {
          setReplyAttachments((prev) => {
            const attachment = prev.find((item) => item.id === id);
            if (attachment) revokeLocalAttachmentPreview(attachment);
            return prev.filter((item) => item.id !== id);
          });
        }}
      />
      {submitError && (
        <p role="alert" className="px-3 pt-1 text-xs text-(--danger)">
          {submitError}
        </p>
      )}
      <div className="flex min-h-14 min-w-0 items-center gap-1.5 overflow-hidden bg-[color-mix(in_srgb,var(--surface)_66%,transparent)] px-2.5 py-2 sm:gap-2 sm:px-3">
        <DiscussionAvatar
          src={composerAvatar}
          viewer
          className="size-9 sm:size-10"
        />
        <CommentFormattingToolbar
          editor={editorController}
          formattingState={formattingState}
          onEditorNeeded={openEditor}
        />
        <button
          type="button"
          aria-label="Post reply"
          disabled={!onGuestIntent && (!canSubmit || isPendingSubmission)}
          onClick={onGuestIntent ?? submit}
          className="grid size-10 shrink-0 place-items-center rounded-full bg-(--accent) text-(--on-accent) shadow-[0_8px_22px_color-mix(in_srgb,var(--accent-shadow)_62%,transparent)] transition-[background-color,opacity] hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) sm:size-11"
        >
          <PaperPlaneTilt size={23} weight="fill" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
