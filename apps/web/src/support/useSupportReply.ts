import type {
  SupportTicketDetail,
  SupportTicketStatus,
} from "@veolms/contracts/support";
import { useState } from "react";

import { useAccountKey } from "../learning/keptWriting";
import { isRepeatsRefusal, usePostSupportMessage } from "../services/support";
import { isWaiting, moveKeptNotes, useSupportDraft } from "./useSupportDraft";

export type ReplyMode = "reply" | "note";

/**
 * Writing in one ticket: what is typed, as what it goes, and sending it. A
 * reply and a team note are two messages, each with its own words and files:
 * what is written for the team never stands in the box for the student.
 */
export function useSupportReply(
  ticket: SupportTicketDetail,
  /** Told once the server has it, also when the box has gone meanwhile. */
  onSent?: (what: {
    note: boolean;
    status: SupportTicketStatus | null;
  }) => void,
  /** All reports of its row, closed together with this one. */
  repeats: readonly { id: string }[] = [],
  /** Told when they turn out to be no longer one row. */
  onRepeatsRefused?: () => void,
) {
  // Apart for the team: a note on a report of one's own must not wait in the
  // box where one answers as the student.
  const replyKey = useAccountKey(
    `veolms-support-reply${ticket.viewerIsStaff ? "-team" : ""}-${ticket.id}`,
  );
  const noteKey = `${replyKey}-note`;
  const [startsAsNote] = useState(() => {
    if (!ticket.viewerIsStaff) return false;
    moveKeptNotes(replyKey, noteKey);
    return isWaiting(noteKey) && !isWaiting(replyKey);
  });
  const [mode, setMode] = useState<ReplyMode>(startsAsNote ? "note" : "reply");
  // Both always here, so the files of one go on uploading beside the other.
  const reply = useSupportDraft("", undefined, replyKey);
  const teamNote = useSupportDraft("", undefined, noteKey);
  const note = ticket.viewerIsStaff && mode === "note";
  const [draft, other] = note ? [teamNote, reply] : [reply, teamNote];
  const post = usePostSupportMessage(ticket.id, ticket.viewerIsStaff);
  const failedAsNote = Boolean(post.variables?.internal);
  const error = post.error && failedAsNote === note ? post.error : null;
  const otherHolds = other.hasText || other.attachments.length > 0;
  /** The kind not shown now came back unsent, and waits under its own name. */
  const otherWaits =
    otherHolds &&
    (other.restoreToken > 0 || Boolean(post.error && failedAsNote !== note));
  const sending = post.isPending || reply.sending || teamNote.sending;
  const canSend =
    draft.hasText && !draft.uploading && !draft.failed && !sending;
  // Replying can close it in the same step: a report is resolved, feedback
  // is marked reviewed.
  const closingStatus =
    ticket.kind === "problem"
      ? ticket.status !== "resolved"
        ? ("resolved" as const)
        : null
      : ticket.status === "new"
        ? ("reviewed" as const)
        : null;
  /** Answers whether it is sent and the box empty. */
  const send = async (close = false) => {
    if (!canSend) return false;
    const status = close ? closingStatus : null;
    const repeatIds = repeats
      .map(({ id }) => id)
      .filter((id) => id !== ticket.id);
    // A promise, not `onSuccess`: that is not called once the panel moved
    // on, and the sent message would wait here as if it were not sent.
    return draft.clearOnceSent(
      post
        .mutateAsync({
          content: draft.draft.markdown,
          attachmentIds: draft.attachmentIds,
          internal: note,
          ...(status ? { status } : {}),
          ...(status && repeatIds.length ? { repeatIds } : {}),
        })
        .then(
          () => onSent?.({ note, status }),
          (error: unknown) => {
            if (isRepeatsRefusal(error)) onRepeatsRefused?.();
            throw error;
          },
        ),
    );
  };
  return {
    draft,
    error,
    otherHolds,
    otherWaits,
    mode,
    setMode,
    note,
    sending,
    canSend,
    closingStatus,
    send,
  };
}
