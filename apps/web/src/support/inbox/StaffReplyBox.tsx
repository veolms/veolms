import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { SparkleIcon as Sparkle } from "@phosphor-icons/react/Sparkle";
import type { SupportTicketDetail } from "@veolms/contracts/support";
import { useContext, useEffect, useRef, useState } from "react";

import { handleRovingTabKeyDown } from "../../accessibility/rovingTabFocus";
import { useSidePanelVariant } from "../../components/useSidePanelVariant";
import { getApiError } from "../../lib/api-error";
import { useDraftVeoReply, useVeoAgentInfo } from "../../services/veo-agent";
import { SupportComposer } from "../SupportComposer";
import { useSupportReply, type ReplyMode } from "../useSupportReply";
import { SaySupport } from "./ListNotice";
import { editorCursorClasses } from "./SupportMessageEditing";
import { clearMutedClasses } from "./supportQueueCatalog";

const footClasses =
  "border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-5 pt-2 pb-4 max-sm:px-4 max-[780px]:pb-[calc(0.75rem+var(--app-inset-bottom))]";

/**
 * Where the team answers the student or leaves a note for itself, at the
 * panel's foot (its `key` is the ticket). On a phone it is one low line
 * until it is written in.
 */
export function StaffReplyBox({
  ticket,
  canReply,
}: {
  ticket: SupportTicketDetail;
  /** False for staff who may read reports but not answer them. */
  canReply: boolean;
}) {
  const say = useContext(SaySupport);
  const firstName = ticket.requester.name.split(" ")[0] || "the student";
  const {
    draft,
    error,
    otherHolds,
    otherWaits,
    mode,
    setMode,
    note,
    sending,
    canSend,
    reply,
    closingStatus,
    send,
  } = useSupportReply(ticket, (sent) =>
    say(
      sent.note
        ? "Note added"
        : `Sent to ${firstName}${sent.status === "resolved" ? " and resolved" : sent.status ? ", marked reviewed" : ""}`,
    ),
  );
  const phone = useSidePanelVariant() === "phone";
  const [writing, setWriting] = useState(false);
  const [stays, setStays] = useState(false);
  const veo = useVeoAgentInfo(canReply);
  const drafting = useDraftVeoReply();
  /** What is in the reply began as Veo's draft. */
  const [drafted, setDrafted] = useState(false);
  if (drafted && !reply.hasText) setDrafted(false);
  const askVeo = () =>
    // Its own callbacks: they are not called once another ticket is open.
    drafting.mutate(ticket.id, {
      onSuccess: (answer) => {
        if (reply.fillIfEmpty(answer.reply)) setDrafted(true);
      },
    });
  const box = useRef<HTMLElement>(null);
  const empty = !draft.hasText && draft.attachments.length === 0;
  // A press on the report above gives it back its room, if nothing is typed.
  useEffect(() => {
    if (!phone || !writing || !empty) return;
    const onPointerDown = (event: PointerEvent) => {
      if ((event.target as Element).closest("[data-open-report]"))
        setWriting(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [phone, writing, empty]);
  const shownMode = useRef(mode);
  shownMode.current = mode;
  const submit = async (close = false) => {
    // The other kind, begun while this one was on its way, stays open.
    if ((await send(close)) && shownMode.current === mode) setWriting(false);
  };
  /** The arrow keys are on the switch: the keyboard stays there. */
  const byArrows = useRef(false);
  /** A press on Reply or Team note goes on in its box. */
  const write = (next: ReplyMode) => {
    setMode(next);
    setStays(false);
    setWriting(true);
    // Its box is open already, so nothing new asks for the cursor.
    if (writing && next === mode)
      box.current?.querySelector<HTMLElement>("[role=textbox]")?.focus();
  };

  if (!canReply) {
    return (
      <p
        className={`${footClasses} m-0 shrink-0 pt-3 text-sm text-(--muted) max-sm:pt-3`}
      >
        You can read reports and feedback, but your role does not include
        answering them.
      </p>
    );
  }

  // Folded away only with nothing begun: words of the other kind stay in reach.
  if (phone && !writing && !otherHolds && empty) {
    return (
      <div className={`${footClasses} flex shrink-0 gap-2 pt-2.5`}>
        <button
          type="button"
          onClick={() => write("reply")}
          className="h-11.5 min-w-0 flex-1 truncate rounded-2xl bg-(--surface-strong) px-3.5 text-left text-[0.9375rem]! text-(--muted) ring-1 ring-[color-mix(in_srgb,var(--text)_14%,transparent)] ring-inset focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          Reply to {firstName}…
        </button>
        <button
          type="button"
          onClick={() => write("note")}
          className="inline-flex h-11.5 shrink-0 items-center gap-2 rounded-2xl bg-(--surface-strong) px-4 text-sm! font-semibold! text-(--text-secondary) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          <LockSimple size={16} aria-hidden="true" />
          Team note
        </button>
      </div>
    );
  }

  return (
    // With many files it is taller than a phone's panel: then it scrolls.
    <section
      ref={box}
      aria-label="Answer"
      className={`${footClasses} min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain`}
    >
      <div className="mb-2 flex items-center gap-2">
        <div
          role="tablist"
          aria-label="Kind of message"
          className="flex shrink-0 gap-1"
        >
          {(
            [
              ["reply", "Reply"],
              ["note", "Team note"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              tabIndex={mode === value ? 0 : -1}
              onKeyDown={(event) => {
                byArrows.current = true;
                handleRovingTabKeyDown(event);
                byArrows.current = false;
              }}
              onClick={() => {
                if (!byArrows.current) return write(value);
                setMode(value);
                setStays(true);
              }}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[0.84rem]! font-semibold! text-(--muted) transition-colors hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) max-[780px]:h-10 ${
                value === "note"
                  ? "aria-selected:bg-amber-400/16 aria-selected:text-amber-700 [:root[data-theme=dark]_&]:aria-selected:text-amber-300"
                  : "aria-selected:bg-(--surface-strong) aria-selected:text-(--text)"
              }`}
            >
              {value === "note" ? (
                <LockSimple size={15} aria-hidden="true" />
              ) : null}
              {label}
            </button>
          ))}
        </div>
        <span className="ml-auto text-right text-xs/4 text-(--muted)">
          {note
            ? "Only the team sees this"
            : ticket.kind === "feedback" && !ticket.contactAllowed
              ? `${firstName} sees it in the app`
              : `${firstName} gets an email`}
        </span>
      </div>
      <SupportComposer
        state={draft}
        documentId={`support-reply-${ticket.id}-${mode}`}
        label={note ? "Team note" : "Your reply"}
        placeholder={
          note ? "Write a note for the team…" : `Write to ${firstName}…`
        }
        autoFocus={writing && !stays}
        foldTools
        anyChatFile
        onSend={() => void submit()}
        minHeightClassName="min-h-14"
        className={`${editorCursorClasses} ${
          note ? `bg-amber-400/8! ring-amber-400/45 ${clearMutedClasses}` : ""
        }`}
        actions={
          <>
            {!note && closingStatus ? (
              <button
                type="button"
                disabled={!canSend}
                onClick={() => void submit(true)}
                className="inline-flex h-9.5 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[0.84rem]! font-semibold! text-emerald-700 transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-65 max-[780px]:h-11 [:root[data-theme=dark]_&]:text-emerald-400"
              >
                <CheckCircle size={17} weight="fill" aria-hidden="true" />
                {closingStatus === "resolved"
                  ? "Reply and resolve"
                  : "Reply, mark read"}
              </button>
            ) : null}
            <button
              type="button"
              disabled={!canSend}
              onClick={() => void submit()}
              className="inline-flex h-9.5 shrink-0 items-center rounded-lg bg-(--accent) px-4 text-sm! font-semibold! text-(--on-accent) transition-[background-color,opacity] hover:bg-(--accent-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-60 max-[780px]:h-11"
            >
              {sending ? "Sending…" : note ? "Add note" : "Send"}
            </button>
          </>
        }
      />
      {note ? null : drafted ? (
        <p role="status" className="m-0 mt-2 text-xs text-(--muted)">
          Veo wrote this draft. Check it and change what is wrong before you
          send it.
        </p>
      ) : veo.data?.canDraftReplies &&
        !draft.hasText &&
        draft.attachments.length === 0 ? (
        <button
          type="button"
          disabled={drafting.isPending || sending}
          onClick={askVeo}
          className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[0.84rem]! font-semibold! text-(--accent-ink,var(--accent)) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-65 max-[780px]:h-11"
        >
          <Sparkle size={16} aria-hidden="true" />
          {drafting.isPending ? "Veo is writing…" : "Draft a reply with Veo"}
        </button>
      ) : null}
      {drafting.error && !note && !draft.hasText ? (
        <p role="alert" className="m-0 mt-2 text-xs font-medium text-rose-500">
          {getApiError(drafting.error).message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 mt-2 text-xs font-medium text-rose-500">
          {error.message}
        </p>
      ) : null}
      {otherWaits ? (
        <p role="alert" className="m-0 mt-2 text-xs font-medium text-rose-500">
          {note
            ? "Your reply is not sent yet. It waits under Reply."
            : "Your note is not sent yet. It waits under Team note."}
        </p>
      ) : null}
    </section>
  );
}
