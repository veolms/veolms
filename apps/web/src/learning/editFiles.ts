import { useMemo, useSyncExternalStore } from "react";
import { useCurrentUser } from "../services/auth";
import {
  revokeLocalAttachmentPreview,
  toInteractionAttachment,
  type InteractionAttachment,
  type LocalComposerAttachment,
} from "../services/learning-interactions/attachment-model";
import type { DiscussionAttachmentUploadContext } from "../services/learning-interactions/learning-interactions.service";
import { accountScopedStorageKey } from "../store/accountScopedStorage";

/*
 * Files added to a post, note or reply being edited, until the edit is saved.
 * Kept beside its words (`keptWriting.ts`) and by the same rules: each edit
 * has its own, two boxes editing one reply show the same ones, and the next
 * person on this tab never sees them. In memory only: a reload drops them.
 */

export type EditFiles = LocalComposerAttachment[];

const NO_FILES: EditFiles = [];
const kept = new Map<string, EditFiles>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const read = (key: string) => kept.get(key) ?? NO_FILES;
const write = (key: string, files: EditFiles) => {
  if (files.length > 0) kept.set(key, files);
  else kept.delete(key);
  listeners.forEach((listener) => listener());
};

/** The files of the edit named `openEdit`, and how to change any edit's. */
export function useEditFiles(openEdit: string | null) {
  const { data: user } = useCurrentUser();
  const account = user?.id ?? "guest";
  const keyOf = (edit: string) => accountScopedStorageKey(account, edit);
  const files = useSyncExternalStore(
    subscribe,
    () => (openEdit === null ? NO_FILES : read(keyOf(openEdit))),
    () => NO_FILES,
  );
  const change = useMemo(() => {
    const key = (edit: string) => accountScopedStorageKey(account, edit);
    return {
      set: (edit: string, next: EditFiles) => write(key(edit), next),
      add: (edit: string, file: LocalComposerAttachment) =>
        write(key(edit), [...read(key(edit)), file]),
      remove: (edit: string, id: string) => {
        const now = read(key(edit));
        now.filter((it) => it.id === id).forEach(revokeLocalAttachmentPreview);
        write(
          key(edit),
          now.filter((it) => it.id !== id),
        );
      },
      /** Takes sent files out; returns whether others were added since. */
      takeOut: (edit: string, sent: EditFiles) => {
        const rest = read(key(edit)).filter((it) => !sent.includes(it));
        write(key(edit), rest);
        return rest.length > 0;
      },
      /** Throws the files away with their edit. */
      discard: (edit: string) => {
        read(key(edit)).forEach(revokeLocalAttachmentPreview);
        write(key(edit), NO_FILES);
      },
      /** A refused edit gets its files back, beside any newer ones. */
      putBack: (edit: string, refused: EditFiles) => {
        const newer = read(key(edit)).filter((it) => !refused.includes(it));
        write(key(edit), [...refused, ...newer]);
      },
    };
  }, [account]);
  return { files, ...change };
}

/** What an edit's files add to its save, and to the post meanwhile. */
export function editFilesToSend(
  files: EditFiles,
  saved: readonly unknown[] | undefined,
  uploadContext: DiscussionAttachmentUploadContext,
) {
  if (files.length === 0) return null;
  const before = saved as InteractionAttachment[] | undefined;
  return {
    baseline: before ? { attachments: before } : {},
    optimistic: {
      attachments: [
        ...(before ?? []),
        ...files.map((file) => ({
          ...toInteractionAttachment(file),
          uploadProgress: undefined,
        })),
      ],
    },
    upload: { __localAttachments: files, __uploadContext: uploadContext },
  };
}
