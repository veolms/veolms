import { useEffect, useRef, useState } from "react";
import {
  revokeLocalAttachmentPreview,
  type LocalComposerAttachment,
} from "../../services/learning-interactions/attachment-model";
import type { EditingEntry } from "./discussionTypes";

type Files = LocalComposerAttachment[];

const NO_FILES: Files = [];

const postOf = (edit: Pick<EditingEntry, "id" | "serverId">) =>
  edit.serverId ?? String(edit.id);

/**
 * Files added to posts being edited, each with its own post: never with the
 * new comment, and still there when another post's edit took the editor for
 * a while. They belong to the account that chose them.
 */
export function useEditAttachments(
  editing: EditingEntry | null,
  accountId: string | undefined,
) {
  const [byPost, setByPost] = useState<Record<string, Files>>({});
  const latest = useRef(byPost);
  const mounted = useRef(false);
  const owner = useRef(accountId);

  const write = (next: Record<string, Files>) => {
    latest.current = next;
    setByPost(next);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      Object.values(latest.current)
        .flat()
        .forEach(revokeLocalAttachmentPreview);
    };
  }, []);

  useEffect(() => {
    if (!accountId || owner.current === accountId) return;
    if (owner.current) {
      Object.values(latest.current)
        .flat()
        .forEach(revokeLocalAttachmentPreview);
      write({});
    }
    owner.current = accountId;
  }, [accountId]);

  const setFiles = (edit: EditingEntry, files: Files) =>
    write({ ...latest.current, [postOf(edit)]: files });

  return {
    /** The files of the edit that is open. */
    editFiles: (editing && byPost[postOf(editing)]) || NO_FILES,
    setEditFiles: setFiles,
    /** Throws an edit's files away with the edit. */
    discardEditFiles: (edit: EditingEntry) => {
      latest.current[postOf(edit)]?.forEach(revokeLocalAttachmentPreview);
      setFiles(edit, NO_FILES);
    },
    /** A refused edit gets its files back, unless it has newer ones. */
    putEditFilesBack: (edit: EditingEntry, files: Files) => {
      if (
        mounted.current &&
        owner.current === accountId &&
        !latest.current[postOf(edit)]?.length
      )
        setFiles(edit, files);
      else files.forEach(revokeLocalAttachmentPreview);
    },
  };
}
