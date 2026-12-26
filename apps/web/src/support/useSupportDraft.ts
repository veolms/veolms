import { useCallback, useEffect, useRef, useState } from "react";
import { isStorageErrorCode, type StorageErrorCode } from "@veolms/contracts";
import { SUPPORT_ATTACHMENTS_PER_MESSAGE } from "@veolms/contracts/support";

import {
  createDiscussionDraft,
  createEmptyDiscussionDraft,
  hasDiscussionDraftContent,
  type DiscussionDraft,
} from "../learning/discussion-editor/types";
import { readKept, writeKept } from "../learning/keptWriting";
import {
  revokeLocalAttachmentPreview,
  type LocalComposerAttachment,
} from "../services/learning-interactions";
import { supportService } from "../services/support";

export interface SupportDraftAttachment {
  id: string;
  file: File;
  fileName: string;
  mimeType: string;
  fileSize: number;
  mediaType: LocalComposerAttachment["mediaType"];
  localPreviewUrl?: string;
  width?: number;
  height?: number;
  state: "uploading" | "ready" | "failed";
  progress: number;
  error?: string;
  /** Refused for the sender's storage space (full, or uploads turned off). */
  storageCode?: StorageErrorCode;
  uploaded?: { id: string };
}

/** Sends one file to the server, reporting progress; answers its record. */
export type DraftFileUploader = (
  file: File,
  dimensions: { width?: number; height?: number },
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
) => Promise<{ id: string }>;

interface KeptMessage {
  markdown: string;
  attachments: SupportDraftAttachment[];
  /** What it was written as: a team note must never come back as a reply. */
  as?: string;
}

/**
 * Messages half written in a panel that moved on to another ticket or task,
 * by the one they belong to, with their files. A reload keeps the words
 * alone (`KeptWords`, in the tab's storage).
 */
const keptDrafts = new Map<string, KeptMessage>();

/**
 * Messages refused after their box had gone, oldest first: newer words are in
 * the way, so each waits until the box is empty.
 */
const refusedMessages = new Map<string, KeptMessage[]>();
/** Lets the box open now take a message that has just been refused. */
const openBoxes = new Map<string, () => unknown>();
/** The kind of message last chosen, also while nothing is written. */
const keptModes = new Map<string, string | undefined>();

/** Messages on their way: their box opened again does not offer them twice. */
const sendingWords = new Map<string, string>();

interface KeptWords {
  markdown: string;
  as?: string;
}
const isKeptWords = (value: unknown): value is KeptWords =>
  typeof value === "object" &&
  value !== null &&
  "markdown" in value &&
  typeof value.markdown === "string";

/** The words waiting under `keepAs`, unless they are being sent. */
export function readKeptWords(keepAs: string): KeptWords | null {
  const words = readKept(keepAs, isKeptWords);
  return words && words.markdown !== sendingWords.get(keepAs) ? words : null;
}

const refusedKey = (keepAs: string) => `${keepAs}:refused`;
const isKeptWordsList = (value: unknown): value is KeptWords[] =>
  Array.isArray(value) && value.every(isKeptWords);

function readRefused(keepAs: string): KeptMessage[] {
  return (
    refusedMessages.get(keepAs) ??
    (readKept(refusedKey(keepAs), isKeptWordsList) ?? []).map((words) => ({
      ...words,
      attachments: [],
    }))
  );
}

function writeRefused(keepAs: string, messages: KeptMessage[]) {
  refusedMessages.set(keepAs, messages);
  const words = messages
    .filter(({ markdown }) => markdown)
    .map(({ markdown, as }) => ({ markdown, as }));
  writeKept(refusedKey(keepAs), words.length ? words : null);
}

/** The one put aside was sent after all, its box already gone. */
export function dropKeptDraft(keepAs: string) {
  keptDrafts.get(keepAs)?.attachments.forEach(revokeLocalAttachmentPreview);
  keptDrafts.delete(keepAs);
  writeKept(keepAs, null);
}

/**
 * A message being written: its text and its files. Each file is uploaded
 * as soon as it is picked, so sending waits only for what is still going.
 * Tasks use the same draft with their own uploader.
 *
 * `keepAs` names whom it is for, under the account (`useAccountKey`): the
 * draft is put aside when its box goes and is there again when the box for
 * the same one opens, its words also after a reload. The box must have a
 * `key` that changes with that name. Its `mode` (a reply or a team note) is
 * kept with the words.
 */
export function useSupportDraft(
  initialMarkdown = "",
  uploadFile: DraftFileUploader = supportService.uploadAttachment,
  keepAs?: string,
) {
  const [kept] = useState((): KeptMessage | undefined => {
    if (!keepAs) return undefined;
    const words = readKeptWords(keepAs) ?? { markdown: "" };
    return keptDrafts.get(keepAs) ?? { ...words, attachments: [] };
  });
  const [mode, setModeNow] = useState(
    () => kept?.as ?? (keepAs ? keptModes.get(keepAs) : undefined),
  );
  const setMode = useCallback(
    (next: string | undefined) => {
      if (keepAs) keptModes.set(keepAs, next);
      setModeNow(next);
    },
    [keepAs],
  );
  const [draft, setDraft] = useState<DiscussionDraft>(() =>
    createDiscussionDraft(kept?.markdown || initialMarkdown),
  );
  const [resetToken, setResetToken] = useState(0);
  // The editor reads its text only when it mounts: a message that comes back
  // is shown by giving it a new identity.
  const [restoreToken, setRestoreToken] = useState(0);
  const [attachments, setAttachments] = useState<SupportDraftAttachment[]>(
    kept?.attachments ?? [],
  );
  const [notice, setNotice] = useState<string | null>(null);
  const uploads = useRef(new Map<string, AbortController>());

  const patch = useCallback(
    (id: string, change: Partial<SupportDraftAttachment>) =>
      setAttachments((list) =>
        list.map((item) => (item.id === id ? { ...item, ...change } : item)),
      ),
    [],
  );

  const upload = useCallback(
    (item: SupportDraftAttachment) => {
      const controller = new AbortController();
      uploads.current.set(item.id, controller);
      uploadFile(
        item.file,
        { width: item.width, height: item.height },
        (progress) => patch(item.id, { progress }),
        controller.signal,
      )
        .then((uploaded) =>
          patch(item.id, { state: "ready", progress: 1, uploaded }),
        )
        .catch((error: { code?: string; message?: string }) => {
          if (error.code === "ERR_CANCELED") return;
          patch(item.id, {
            state: "failed",
            error: error.message ?? "The file could not be uploaded.",
            ...(isStorageErrorCode(error.code)
              ? { storageCode: error.code }
              : {}),
          });
        })
        .finally(() => uploads.current.delete(item.id));
    },
    [patch, uploadFile],
  );

  // The list as last drawn, so a file can be counted and started outside a
  // state update (React runs those later, and twice in development).
  const latest = useRef(attachments);
  latest.current = attachments;
  const latestDraft = useRef(draft);
  latestDraft.current = draft;

  const latestMode = useRef(mode);
  latestMode.current = mode;
  /** The message on its way, as it was sent. */
  const sentRef = useRef<KeptMessage | null>(null);
  const isAsSent = useCallback(
    () =>
      latestDraft.current.markdown === sentRef.current?.markdown &&
      latest.current === sentRef.current.attachments,
    [],
  );
  /**
   * What the words here count as. Unchanged since they were sent, that is what
   * they were sent as, whichever kind was chosen meanwhile. Changed since,
   * they stay a team note if either was one.
   */
  const kind = useCallback(
    () =>
      sentRef.current && (isAsSent() || sentRef.current.as === "note")
        ? sentRef.current.as
        : latestMode.current,
    [isAsSent],
  );

  // Only what changed here is written: a box opened and left empty must not
  // wipe words that are on their way or were refused meanwhile.
  const savedRef = useRef<KeptWords>({ markdown: draft.markdown, as: mode });
  const saveWords = useCallback(() => {
    const saved = savedRef.current;
    const now = { markdown: latestDraft.current.markdown, as: kind() };
    if (
      !keepAs ||
      (saved.markdown === now.markdown &&
        (!now.markdown || saved.as === now.as))
    )
      return;
    savedRef.current = now;
    writeKept(
      keepAs,
      now.markdown && now.markdown !== initialMarkdown ? now : null,
    );
  }, [keepAs, initialMarkdown, kind]);
  useEffect(saveWords, [saveWords, draft.markdown, mode]);

  const addAttachment = useCallback(
    (local: LocalComposerAttachment) => {
      if (latest.current.length >= SUPPORT_ATTACHMENTS_PER_MESSAGE) {
        revokeLocalAttachmentPreview(local);
        setNotice(
          `You can add up to ${SUPPORT_ATTACHMENTS_PER_MESSAGE} files to one message.`,
        );
        return;
      }
      const added: SupportDraftAttachment = {
        id: local.id,
        file: local.file,
        fileName: local.fileName,
        mimeType: local.mimeType,
        fileSize: local.fileSize,
        mediaType: local.mediaType,
        localPreviewUrl: local.localPreviewUrl,
        width: local.width,
        height: local.height,
        state: "uploading",
        progress: 0,
      };
      latest.current = [...latest.current, added];
      setAttachments((list) => [...list, added]);
      upload(added);
    },
    [upload],
  );

  const retryAttachment = useCallback(
    (id: string) => {
      const item = latest.current.find(
        (candidate) => candidate.id === id && candidate.state === "failed",
      );
      if (!item) return;
      patch(id, { state: "uploading", progress: 0, error: undefined });
      upload(item);
    },
    [patch, upload],
  );

  const removeAttachment = useCallback((id: string) => {
    uploads.current.get(id)?.abort();
    setAttachments((list) => {
      const removed = list.find((item) => item.id === id);
      if (removed) revokeLocalAttachmentPreview(removed);
      return list.filter((item) => item.id !== id);
    });
    setNotice(null);
  }, []);

  const isEmpty = useCallback(
    () =>
      !hasDiscussionDraftContent(latestDraft.current) &&
      latest.current.length === 0,
    [],
  );

  /** Shows the refused message that waited longest, if the box is empty. */
  const takeRefused = useCallback(() => {
    if (!keepAs || !isEmpty()) return false;
    const [next, ...rest] = readRefused(keepAs);
    if (!next) return false;
    writeRefused(keepAs, rest);
    latest.current = next.attachments;
    latestDraft.current = createDiscussionDraft(next.markdown);
    savedRef.current = { markdown: next.markdown, as: next.as };
    writeKept(keepAs, next.markdown ? savedRef.current : null);
    setAttachments(next.attachments);
    setDraft(latestDraft.current);
    setMode(next.as);
    setRestoreToken((token) => token + 1);
    return true;
  }, [keepAs, isEmpty, setMode]);

  const reset = useCallback(() => {
    if (keepAs) {
      keptDrafts.delete(keepAs);
      writeKept(keepAs, null);
    }
    for (const controller of uploads.current.values()) controller.abort();
    uploads.current.clear();
    latest.current.forEach(revokeLocalAttachmentPreview);
    setAttachments([]);
    const empty = createEmptyDiscussionDraft();
    // At once: a box closed in the same step must not put the words aside.
    latest.current = [];
    latestDraft.current = empty;
    setNotice(null);
    // Not both: clearing the editor would wipe the words just shown.
    if (takeRefused()) return;
    setDraft(empty);
    setResetToken((token) => token + 1);
  }, [keepAs, takeRefused]);

  /** Puts the message aside for when its box opens again. */
  const putAside = useCallback(() => {
    if (!keepAs) return;
    if (
      (hasDiscussionDraftContent(latestDraft.current) &&
        latestDraft.current.markdown !== initialMarkdown) ||
      latest.current.length > 0
    ) {
      keptDrafts.set(keepAs, {
        markdown: latestDraft.current.markdown,
        as: kind(),
        attachments: latest.current.map((item) =>
          item.state === "uploading"
            ? {
                ...item,
                state: "failed",
                error: "The upload stopped when you left. Try again.",
              }
            : item,
        ),
      });
    } else {
      keptDrafts.delete(keepAs);
    }
  }, [initialMarkdown, keepAs, kind]);

  // Leaving the page stops what is still uploading and frees the previews,
  // unless the message is put aside for later.
  const goneRef = useRef(false);
  useEffect(() => {
    goneRef.current = false;
    if (keepAs) {
      openBoxes.set(keepAs, takeRefused);
      takeRefused();
    }
    return () => {
      goneRef.current = true;
      if (keepAs && openBoxes.get(keepAs) === takeRefused)
        openBoxes.delete(keepAs);
      for (const controller of uploads.current.values()) controller.abort();
      if (!keepAs) latest.current.forEach(revokeLocalAttachmentPreview);
      // On its way: put aside only if it is refused, so it is not sent twice.
      else if (sentRef.current && isAsSent()) keptDrafts.delete(keepAs);
      else putAside();
    };
  }, [keepAs, putAside, isAsSent, takeRefused]);

  /**
   * Empties the box once the message is sent, also after the box has gone.
   * What was written or added while it was on its way stays. A message the
   * server refused is put back. Answers whether the box was emptied.
   */
  const clearOnceSent = useCallback(
    (request: Promise<unknown>): Promise<boolean> => {
      const sent = latestDraft.current.markdown;
      const sentFiles = latest.current;
      const isSentFile = ({ id }: SupportDraftAttachment) =>
        sentFiles.some((file) => file.id === id);
      const message: KeptMessage = {
        markdown: sent,
        attachments: sentFiles,
        as: latestMode.current,
      };
      sentRef.current = message;
      if (keepAs) sendingWords.set(keepAs, sent);
      const settle = () => {
        sentRef.current = null;
        if (keepAs && sendingWords.get(keepAs) === sent)
          sendingWords.delete(keepAs);
      };
      /** Words that stay in the open box take the tab along with them. */
      const keepKind = (as: string | undefined) => {
        if (goneRef.current || isEmpty() || as === latestMode.current) return;
        latestMode.current = as;
        setMode(as);
      };
      return request.then(
        () => {
          const emptied =
            !goneRef.current &&
            latestDraft.current.markdown === sent &&
            latest.current.every(isSentFile);
          // Once sent, only words that still hold the note stay one: an answer
          // written in its place must not go to the team alone.
          const as = latestDraft.current.markdown.includes(sent.trim())
            ? kind()
            : latestMode.current;
          if (!emptied) keepKind(as);
          settle();
          if (emptied) {
            reset();
            return true;
          }
          sentFiles.forEach(revokeLocalAttachmentPreview);
          if (!goneRef.current) {
            saveWords();
            setAttachments((list) => list.filter((item) => !isSentFile(item)));
            if (latestDraft.current.markdown === sent) {
              setDraft(createEmptyDiscussionDraft());
              setResetToken((token) => token + 1);
            }
            return false;
          }
          if (!keepAs) return false;
          const aside = keptDrafts.get(keepAs);
          const words = readKept(keepAs, isKeptWords);
          const own = latestDraft.current.markdown;
          // Put aside by this box, and not open again yet.
          if (own !== sent && !openBoxes.has(keepAs)) {
            if (aside?.markdown === own) aside.as = as;
            if (words?.markdown === own) writeKept(keepAs, { ...words, as });
          }
          if (aside)
            keptDrafts.set(keepAs, {
              ...aside,
              markdown: aside.markdown === sent ? "" : aside.markdown,
              attachments: aside.attachments.filter(
                (item) => !isSentFile(item),
              ),
            });
          if (words?.markdown === sent) writeKept(keepAs, null);
          return false;
        },
        () => {
          // Left with changed words: those were put aside then.
          const changed = !isAsSent();
          keepKind(kind());
          settle();
          if (!goneRef.current || !keepAs || changed) return false;
          const words = readKept(keepAs, isKeptWords);
          const newer = words !== null && words.markdown !== sent;
          // An edit begun anew replaces the one that was refused.
          if (initialMarkdown) {
            if (!newer && !keptDrafts.has(keepAs)) writeKept(keepAs, message);
            return false;
          }
          if (!newer) writeKept(keepAs, null);
          writeRefused(keepAs, [...readRefused(keepAs), message]);
          openBoxes.get(keepAs)?.();
          return false;
        },
      );
    },
    [
      keepAs,
      initialMarkdown,
      isAsSent,
      isEmpty,
      kind,
      reset,
      saveWords,
      setMode,
    ],
  );

  const uploading = attachments.some((item) => item.state === "uploading");
  const failed = attachments.some((item) => item.state === "failed");
  return {
    draft,
    setDraft,
    mode,
    setMode,
    resetToken,
    restoreToken,
    attachments,
    notice,
    setNotice,
    addAttachment,
    retryAttachment,
    removeAttachment,
    reset,
    clearOnceSent,
    uploading,
    failed,
    hasText: hasDiscussionDraftContent(draft),
    attachmentIds: attachments.flatMap((item) =>
      item.uploaded ? [item.uploaded.id] : [],
    ),
  };
}

export type SupportDraftState = ReturnType<typeof useSupportDraft>;
