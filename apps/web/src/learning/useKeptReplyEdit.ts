import { getServerEntityId } from "../services/learning-interactions/interaction-entities";
import type { CommentReply } from "./CommentCard";
import { createDiscussionDraft } from "./discussion-editor/types";
import { isKeptText, useKeptWriting } from "./keptWriting";

/** The edit of one reply: open while there is kept text for it. */
export function useKeptReplyEdit(reply: CommentReply) {
  const [text, setEditText, putEditBack] = useKeptWriting(
    `veolms-reply-edit-${getServerEntityId(reply) ?? reply.clientId ?? reply.id}`,
    isKeptText,
  );
  return {
    editing: text !== null,
    editDraft: createDiscussionDraft(text ?? ""),
    editUnsaved:
      text !== null && text !== (reply.content?.markdown ?? reply.text),
    setEditText,
    putEditBack,
  };
}
