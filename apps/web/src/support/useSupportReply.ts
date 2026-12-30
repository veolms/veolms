import type { SupportTicketDetail } from "@veolms/contracts/support";
import { useState } from "react";

import { useAccountKey } from "../learning/keptWriting";
import { usePostSupportMessage } from "../services/support";
import { useSupportDraft } from "./useSupportDraft";

export type ReplyMode = "reply" | "note";

/** Writing in one ticket: what is typed, as what it goes, and sending it. */
export function useSupportReply(ticket: SupportTicketDetail) {
  // Apart for the team: a note on a report of one's own must not wait in the
  // box where one answers as the student.
  const keepAs = useAccountKey(
    `veolms-support-reply${ticket.viewerIsStaff ? "-team" : ""}-${ticket.id}`,
  );
  const draft = useSupportDraft("", undefined, keepAs);
  const mode: ReplyMode = draft.mode === "note" ? "note" : "reply";
  const post = usePostSupportMessage(ticket.id, ticket.viewerIsStaff);
  const setMode: (next: ReplyMode) => void = draft.setMode;
  const note = ticket.viewerIsStaff && mode === "note";
  const sending = post.isPending || draft.sending;
  // A learner's words go to the team even when a file could not be uploaded.
  const canSend =
    draft.hasText &&
    !draft.uploading &&
    !(ticket.viewerIsStaff && draft.failed) &&
    !sending;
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
  /** Files that did not go with the reply just sent. */
  const [leftOutFiles, setLeftOutFiles] = useState<string[]>([]);
  const send = (close = false) => {
    if (!canSend) return;
    const files = draft.attachments;
    setLeftOutFiles([]);
    // A promise, not `onSuccess`: that is not called once the panel moved
    // on, and the sent message would wait here as if it were not sent.
    const request = post.mutateAsync({
      content: draft.draft.markdown,
      attachmentIds: draft.attachmentIds,
      internal: note,
      ...(close && closingStatus ? { status: closingStatus } : {}),
    });
    void draft.clearOnceSent(request);
    void request.then(
      (saved) => {
        const there = new Set(
          saved.messages.flatMap((message) =>
            message.attachments.map((file) => file.id),
          ),
        );
        setLeftOutFiles(
          files
            .filter((file) => !file.uploaded || !there.has(file.uploaded.id))
            .map((file) => file.fileName),
        );
      },
      // Said beside the box (`post.error`).
      () => undefined,
    );
  };
  return {
    draft,
    post,
    mode,
    setMode,
    note,
    sending,
    canSend,
    closingStatus,
    leftOutFiles,
    send,
  };
}
