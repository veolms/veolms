import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getServerEntityId } from "../services/learning-interactions/interaction-entities";
import type { CommentReply } from "./CommentCard";
import { createDiscussionDraft } from "./discussion-editor/types";
import { useEditFiles, type EditFiles } from "./editFiles";
import { isKeptText, useKeptWriting } from "./keptWriting";

const OTHER_FORM_REST_MS = 400;

/** The name a reply's edit is kept under, its words and its files. */
export const keptReplyEdit = (replyId: string | number) =>
  `veolms-reply-edit-${replyId}`;

/** The edit of one reply: open while there is kept text for it. */
export function useKeptReplyEdit(reply: CommentReply) {
  const name = keptReplyEdit(
    getServerEntityId(reply) ?? reply.clientId ?? reply.id,
  );
  const [text, setText, putTextBack] = useKeptWriting(name, isKeptText);
  const editFiles = useEditFiles(name);
  // The reply can be open in the list and in its thread at once, and an
  // editor reads its text only as it mounts: words written in the other form
  // give this one's editor a new identity, once the typing there has rested.
  const held = useRef(text);
  const [editor, setEditor] = useState({ round: 0, focus: true });
  // Only once the new editor stands: a key pressed in the old one before that
  // is still typed over older words.
  useLayoutEffect(() => {
    held.current = text;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the words the new editor mounted with
  }, [editor.round]);
  useEffect(() => {
    if (text === held.current) return undefined;
    if (text === null || held.current === null) {
      // The form closed, or opens now with these words.
      held.current = text;
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setEditor(({ round }) => ({ round: round + 1, focus: false }));
    }, OTHER_FORM_REST_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  const setEditText = (
    next: string | null | ((now: string | null) => string),
  ) =>
    setText((now) => {
      const value = typeof next === "function" ? next(now) : next;
      if (now === null || value === null) held.current = value;
      if (now === null) setEditor(({ round }) => ({ round, focus: true }));
      return value;
    });
  /** Typed in this form. Typed over older words, the newer ones show first. */
  const typeEdit = (next: string) =>
    setText((now) => {
      if (now === null || now === held.current) return (held.current = next);
      setEditor(({ round }) => ({ round: round + 1, focus: true }));
      return now;
    });
  return {
    editorRound: editor.round,
    editorFocus: editor.focus,
    editing: text !== null,
    editDraft: createDiscussionDraft(text ?? ""),
    editUnsaved:
      text !== null &&
      (editFiles.files.length > 0 ||
        text !== (reply.content?.markdown ?? reply.text)),
    editFiles: editFiles.files,
    addEditFile: (file: EditFiles[number]) => editFiles.add(name, file),
    removeEditFile: (id: string) => editFiles.remove(name, id),
    setEditText,
    typeEdit,
    /** Closes the form of an edit that was sent. */
    closeSentEdit: (sent: EditFiles) => {
      setEditText(null);
      editFiles.takeOut(name, sent);
    },
    cancelEdit: () => {
      setEditText(null);
      editFiles.discard(name);
    },
    putEditBack: (refused: string, files: EditFiles) => {
      putTextBack(refused);
      editFiles.putBack(name, files);
    },
  };
}
