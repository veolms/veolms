import { useCallback, useEffect, useRef, useState } from "react";
import { isStorageErrorCode, type StorageErrorCode } from "@veolms/contracts";
import { SUPPORT_ATTACHMENTS_PER_MESSAGE } from "@veolms/contracts/support";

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

/**
 * Messages half written in a panel that moved on to another ticket or task,
 * by the one they belong to. Gone on a reload, as the box always was.
 */
const keptDrafts = new Map<
  string,
  { markdown: string; attachments: SupportDraftAttachment[] }
>();

/**
 * A message being written: its text and its files. Each file is uploaded
 * as soon as it is picked, so sending waits only for what is still going.
 * Tasks use the same draft with their own uploader.
 *
 * `keepAs` names whom it is for: the draft is put aside when its box goes
 * and is there again when the box for the same one opens. The box must have
 * that name as its `key`.
 */
export function useSupportDraft(
  initialMarkdown = "",
  uploadFile: DraftFileUploader = supportService.uploadAttachment,
  keepAs?: string,
) {
  const [kept] = useState(() => (keepAs ? keptDrafts.get(keepAs) : undefined));
  const [draft, setDraft] = useState<DiscussionDraft>(() =>
    createDiscussionDraft(kept?.markdown ?? initialMarkdown),
  );
  const [resetToken, setResetToken] = useState(0);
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

  const reset = useCallback(() => {
    if (keepAs) keptDrafts.delete(keepAs);
    for (const controller of uploads.current.values()) controller.abort();
    uploads.current.clear();
    setAttachments((list) => {
      list.forEach(revokeLocalAttachmentPreview);
      return [];
    });
    setDraft(createEmptyDiscussionDraft());
    setResetToken((token) => token + 1);
    setNotice(null);
  }, [keepAs]);

  /** Puts the message aside for when its box opens again. */
  const putAside = useCallback(() => {
    if (!keepAs) return;
    if (
      hasDiscussionDraftContent(latestDraft.current) ||
      latest.current.length > 0
    ) {
      keptDrafts.set(keepAs, {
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
      });
    } else {
      keptDrafts.delete(keepAs);
    }
  }, [keepAs]);

  // Leaving the page stops what is still uploading and frees the previews,
  // unless the message is put aside for later.
  const goneRef = useRef(false);
  const sendingRef = useRef(false);
  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      for (const controller of uploads.current.values()) controller.abort();
      if (!keepAs) latest.current.forEach(revokeLocalAttachmentPreview);
      // On its way: put aside only if it is refused, so it is not sent twice.
      else if (sendingRef.current) keptDrafts.delete(keepAs);
      else putAside();
    };
  }, [keepAs, putAside]);

  /** Empties the box once the message is sent, also after the box has gone. */
  const clearOnceSent = useCallback(
    (request: Promise<unknown>) => {
      sendingRef.current = true;
      request.then(
        () => {
          sendingRef.current = false;
          if (!goneRef.current) reset();
          else latest.current.forEach(revokeLocalAttachmentPreview);
        },
        () => {
          sendingRef.current = false;
          if (goneRef.current && keepAs && !keptDrafts.has(keepAs)) putAside();
        },
      );
    },
    [keepAs, putAside, reset],
  );

  const uploading = attachments.some((item) => item.state === "uploading");
  const failed = attachments.some((item) => item.state === "failed");
  return {
    draft,
    setDraft,
    resetToken,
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
