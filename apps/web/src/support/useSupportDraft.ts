import { useCallback, useEffect, useRef, useState } from "react";
import { isStorageErrorCode, type StorageErrorCode } from "@veolms/contracts";
import { SUPPORT_ATTACHMENTS_PER_MESSAGE } from "@veolms/contracts/support";

import { holdPageReload, holdPageReloadWhile } from "../lib/chunk-reload";

import {
  createDiscussionDraft,
  createEmptyDiscussionDraft,
  hasDiscussionDraftContent,
  type DiscussionDraft,
} from "../learning/discussion-editor/types";
import {
  revokeLocalAttachmentPreview,
  type LocalComposerAttachment,
} from "../services/learning-interactions";
import { supportService } from "../services/support";
import { authStore } from "../store/auth.store";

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
  mode?: string;
}

/**
 * Messages waiting for their box, by whom they are for: one half written when
 * the panel moved on, and those the server refused after that. The box shows
 * the first; the next one waits until the box is empty, so nothing replaces
 * newer words. Gone on a reload, as the box always was.
 */
const keptMessages = new Map<string, KeptMessage[]>();
/** The kind of message last chosen, also while nothing is written. */
const keptModes = new Map<string, string | undefined>();
/** Lets the box open now for a name take a message that has just come back. */
const openBoxes = new Map<string, () => void>();

// A message put aside is only here: the app does not reload itself over it
// while its owner is signed in. Signed out, or another account on a shared
// tab, it does not count: it would hold the tab on an old build for good.
holdPageReloadWhile(() => {
  const account = authStore.getState().user?.id;
  return (
    Boolean(account) &&
    [...keptMessages.keys()].some((keepAs) => keepAs.startsWith(`${account}:`))
  );
});

/** Takes a message out: the box that shows it holds it from now on. */
function takeKept(
  keepAs: string,
  message = keptMessages.get(keepAs)?.[0],
): KeptMessage | undefined {
  const rest = (keptMessages.get(keepAs) ?? []).filter(
    (item) => item !== message,
  );
  if (rest.length) keptMessages.set(keepAs, rest);
  else keptMessages.delete(keepAs);
  return message;
}

/** The one put aside was sent after all, its box already gone. */
export function dropKeptDraft(keepAs: string) {
  takeKept(keepAs)?.attachments.forEach(revokeLocalAttachmentPreview);
}

/**
 * A message being written: its text and its files. Each file is uploaded
 * as soon as it is picked, so sending waits only for what is still going.
 * Tasks use the same draft with their own uploader.
 *
 * `keepAs` names whom it is for: the draft is put aside when its box goes
 * and is there again when the box for the same one opens. The account is part
 * of the name, and the box must have a `key` that changes with it.
 */
export function useSupportDraft(
  initialMarkdown = "",
  uploadFile: DraftFileUploader = supportService.uploadAttachment,
  keepAs?: string,
) {
  const [kept] = useState(() =>
    keepAs ? keptMessages.get(keepAs)?.[0] : undefined,
  );
  // The message of this box that is among the kept ones.
  const own = useRef(kept);
  const [mode, setModeNow] = useState(() =>
    kept ? kept.mode : keepAs ? keptModes.get(keepAs) : undefined,
  );
  const [draft, setDraft] = useState<DiscussionDraft>(() =>
    createDiscussionDraft(kept?.markdown ?? initialMarkdown),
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
  // Files attached and not yet sent, or words brought back into the box
  // (nobody typed them here): the app does not reload itself.
  const unsent =
    attachments.length > 0 ||
    (Boolean(keepAs) && hasDiscussionDraftContent(draft));
  useEffect(() => (unsent ? holdPageReload() : undefined), [unsent]);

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

  /** Which kind of message this is, for a box that offers more than one. */
  const setMode = useCallback(
    (next: string | undefined) => {
      if (keepAs) keptModes.set(keepAs, next);
      latestMode.current = next;
      setModeNow(next);
    },
    [keepAs],
  );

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

  const show = useCallback(
    (message: KeptMessage) => {
      latestDraft.current = createDiscussionDraft(message.markdown);
      latest.current = message.attachments;
      setDraft(latestDraft.current);
      setAttachments(message.attachments);
      setMode(message.mode);
      setRestoreToken((token) => token + 1);
    },
    [setMode],
  );

  const reset = useCallback(() => {
    for (const controller of uploads.current.values()) controller.abort();
    uploads.current.clear();
    latest.current.forEach(revokeLocalAttachmentPreview);
    setNotice(null);
    const next = keepAs ? takeKept(keepAs) : undefined;
    if (next) {
      show(next);
      return;
    }
    latest.current = [];
    latestDraft.current = createEmptyDiscussionDraft();
    setAttachments(latest.current);
    setDraft(latestDraft.current);
    setResetToken((token) => token + 1);
  }, [keepAs, show]);

  const isEmpty = useCallback(
    () =>
      !hasDiscussionDraftContent(latestDraft.current) &&
      latest.current.length === 0,
    [],
  );

  /** Puts the message aside for when its box opens again. */
  const putAside = useCallback(
    (refused = false) => {
      if (!keepAs || isEmpty()) return;
      const message: KeptMessage = {
        markdown: latestDraft.current.markdown,
        attachments: latest.current.map((item) =>
          item.state === "uploading"
            ? {
                ...item,
                state: "failed",
                error: "The upload stopped when you left. Try again.",
              }
            : item,
        ),
        mode: latestMode.current,
      };
      own.current = message;
      const others = keptMessages.get(keepAs) ?? [];
      // What was written last is shown first.
      keptMessages.set(
        keepAs,
        refused ? [...others, message] : [message, ...others],
      );
    },
    [keepAs, isEmpty],
  );

  // Leaving the page stops what is still uploading and frees the previews,
  // unless the message is put aside for later.
  const goneRef = useRef(false);
  const sendingRef = useRef(false);
  useEffect(() => {
    goneRef.current = false;
    const takeReturned = () => {
      if (!keepAs || !isEmpty()) return;
      const returned = takeKept(keepAs);
      if (returned) show(returned);
    };
    if (keepAs) {
      if (own.current) takeKept(keepAs, own.current);
      openBoxes.set(keepAs, takeReturned);
      takeReturned();
    }
    return () => {
      goneRef.current = true;
      if (keepAs && openBoxes.get(keepAs) === takeReturned)
        openBoxes.delete(keepAs);
      for (const controller of uploads.current.values()) controller.abort();
      if (!keepAs) latest.current.forEach(revokeLocalAttachmentPreview);
      // On its way: put aside only if it is refused, so it is not sent twice.
      else if (!sendingRef.current) putAside();
    };
  }, [keepAs, putAside, isEmpty, show]);

  /**
   * Takes what was sent out of the box once it is sent, also after the box has
   * gone. Words and files added while it was on its way stay.
   */
  const clearOnceSent = useCallback(
    (request: Promise<unknown>) => {
      sendingRef.current = true;
      // The box may be gone before the answer, with the words only in it.
      const release = holdPageReload();
      void request.then(release, release);
      const sent = {
        mode: latestMode.current,
        markdown: latestDraft.current.markdown,
        files: latest.current,
      };
      request.then(
        () => {
          sendingRef.current = false;
          const now = latestDraft.current.markdown;
          // Added to the end of what was sent: only the addition is left.
          // Changed in any other way, the words stay as they stand.
          const markdown =
            now === sent.markdown
              ? ""
              : now.startsWith(sent.markdown)
                ? now.slice(sent.markdown.length).trimStart()
                : now;
          const attachments = latest.current.filter(
            (item) => !sent.files.some((file) => file.id === item.id),
          );
          if (!markdown.trim() && attachments.length === 0) {
            if (!goneRef.current) reset();
            else latest.current.forEach(revokeLocalAttachmentPreview);
            return;
          }
          sent.files.forEach(revokeLocalAttachmentPreview);
          const rest = { markdown, attachments, mode: latestMode.current };
          if (!goneRef.current) {
            show(rest);
          } else if (keepAs) {
            latestDraft.current = createDiscussionDraft(markdown);
            latest.current = attachments;
            putAside();
            openBoxes.get(keepAs)?.();
          }
        },
        () => {
          sendingRef.current = false;
          // Refused words are again what they were sent as, whichever kind was
          // chosen meanwhile. Words changed since stay a team note if either was.
          const same =
            latestDraft.current.markdown === sent.markdown &&
            latest.current === sent.files;
          const mode =
            same || sent.mode === "note" ? sent.mode : latestMode.current;
          if (!goneRef.current) {
            if (mode !== latestMode.current) setMode(mode);
            return;
          }
          if (!keepAs) return;
          latestMode.current = mode;
          putAside(true);
          openBoxes.get(keepAs)?.();
        },
      );
    },
    [keepAs, putAside, reset, setMode, show],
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
