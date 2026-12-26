import { useEffect, useRef, useState } from "react";
import { getServerEntityId } from "../services/learning-interactions/interaction-entities";
import type { CommentReply } from "./CommentCard";
import { createDiscussionDraft } from "./discussion-editor/types";
import { isKeptText, useKeptWriting } from "./keptWriting";

const OTHER_FORM_REST_MS = 400;

/** The edit of one reply: open while there is kept text for it. */
export function useKeptReplyEdit(reply: CommentReply) {
  const [text, setText, putEditBack] = useKeptWriting(
    `veolms-reply-edit-${getServerEntityId(reply) ?? reply.clientId ?? reply.id}`,
    isKeptText,
  );
  // The reply can be open in the list and in its thread at once, and an
  // editor reads its text only as it mounts: words written in the other form
  // give this one's editor a new identity, once the typing there has rested.
  const held = useRef(text);
  const [editor, setEditor] = useState({ round: 0, focus: true });
  useEffect(() => {
    if (text === held.current) return undefined;
    if (text === null || held.current === null) {
      // The form closed, or opens now with these words.
      held.current = text;
      return undefined;
    }
    const timer = window.setTimeout(() => {
      held.current = text;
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
      held.current = now;
      setEditor(({ round }) => ({ round: round + 1, focus: true }));
      return now;
    });
  return {
    editorRound: editor.round,
    editorFocus: editor.focus,
    editing: text !== null,
    editDraft: createDiscussionDraft(text ?? ""),
    editUnsaved:
      text !== null && text !== (reply.content?.markdown ?? reply.text),
    setEditText,
    typeEdit,
    putEditBack,
  };
}
