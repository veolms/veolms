import type { SupportTicketDetail } from "@veolms/contracts/support";
import { useState } from "react";

import { usePostSupportMessage } from "../services/support";
import { useAuthStore } from "../store/auth.store";
import { useSupportDraft } from "./useSupportDraft";

export type ReplyMode = "reply" | "note";
/** A private note put aside must not come back as a reply to the student. */
const keptModes = new Map<string, ReplyMode>();

/** Writing in one ticket: what is typed, as what it goes, and sending it. */
export function useSupportReply(ticket: SupportTicketDetail) {
  const viewerId = useAuthStore((state) => state.user?.id);
  const keepAs = `${viewerId}:ticket:${ticket.id}`;
  const draft = useSupportDraft("", undefined, keepAs);
  const post = usePostSupportMessage(ticket.id, ticket.viewerIsStaff);
  const [mode, setModeNow] = useState(keptModes.get(keepAs) ?? "reply");
  const setMode = (next: ReplyMode) => {
    keptModes.set(keepAs, next);
    setModeNow(next);
  };
  const note = ticket.viewerIsStaff && mode === "note";
  const canSend =
    draft.hasText && !draft.uploading && !draft.failed && !post.isPending;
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
  const send = (close = false) => {
    if (!canSend) return;
    // A promise, not `onSuccess`: that is not called once the panel moved
    // on, and the sent message would wait here as if it were not sent.
    draft.clearOnceSent(
      post.mutateAsync({
        content: draft.draft.markdown,
        attachmentIds: draft.attachmentIds,
        internal: note,
        ...(close && closingStatus ? { status: closingStatus } : {}),
      }),
    );
  };
  return { draft, post, mode, setMode, note, canSend, closingStatus, send };
}
