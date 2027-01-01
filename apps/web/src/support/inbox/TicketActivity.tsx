import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { FlagIcon as Flag } from "@phosphor-icons/react/Flag";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PushPinIcon as PushPin } from "@phosphor-icons/react/PushPin";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UserCircleIcon as UserCircle } from "@phosphor-icons/react/UserCircle";
import { WrenchIcon as Wrench } from "@phosphor-icons/react/Wrench";
import type {
  SupportEvent,
  SupportMessage,
  SupportPriority,
  SupportTicketCategory,
  SupportTicketDetail,
  SupportTicketStatus,
} from "@veolms/contracts/support";
import { useContext, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";

import { fullId } from "../../components/addressIds";
import { CheckboxIndicator } from "../../components/Checkbox";
import { TimeAgo } from "../../components/TimeAgo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useSupportMessageAction } from "../../services/support";
import { useAuthStore } from "../../store/auth.store";
import { SupportMessageBody } from "../SupportConversation";
import { SUPPORT_CATEGORIES, SUPPORT_STATUSES } from "../supportCatalog";
import {
  SupportDeleteConfirm,
  SupportMessageEditor,
  useBackToMenu,
  useEditWaiting,
} from "./SupportMessageEditing";
import { SupportNoteCard } from "./SupportNoteCard";
import { Fold } from "./Fold";
import { SaySupport } from "./ListNotice";
import {
  AssigneeAvatar,
  PriorityIcon,
  QUEUE_PRIORITIES,
  StatusIcon,
} from "./supportQueueCatalog";

type Entry =
  | { kind: "reported"; at: string }
  | { kind: "message"; at: string; message: SupportMessage }
  | { kind: "event"; at: string; event: SupportEvent };

/** Oldest first; what happened in one step keeps the order it was logged in. */
function inOrder(entries: Entry[]): Entry[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort(
      (left, right) =>
        Date.parse(left.entry.at) - Date.parse(right.entry.at) ||
        left.index - right.index,
    )
    .map(({ entry }) => entry);
}

/**
 * The team's side of the conversation, oldest first: replies and team notes,
 * pinned notes before them. What was done to the report (assigned, status
 * changed, ...) is folded away in History, or shown between the messages.
 */
export function TicketActivity({
  ticket,
  canManage,
  onHandOff,
}: {
  ticket: SupportTicketDetail;
  canManage: boolean;
  onHandOff: () => void;
}) {
  const [stepsBetween, setStepsBetween] = useState(false);
  const viewerId = useAuthStore((state) => state.user?.id);
  const [params] = useSearchParams();
  const linkedNote = fullId(params.get("note") ?? "");
  const staff = ticket.staff;

  const pinned = ticket.messages.filter(
    (message) => message.internal && message.pinned,
  );
  const messages = ticket.messages
    .filter((message) => !(message.internal && message.pinned))
    .map((message) => ({
      kind: "message" as const,
      at: message.createdAt,
      message,
    }));
  const steps = inOrder([
    { kind: "reported", at: ticket.createdAt },
    ...(staff?.events ?? []).map((event) => ({
      kind: "event" as const,
      at: event.createdAt,
      event,
    })),
  ]);
  const entries = stepsBetween ? inOrder([...steps, ...messages]) : messages;

  // Opened from a note's link: brought into view and marked.
  useEffect(() => {
    if (!linkedNote) return;
    const element = document.getElementById(`support-note-${linkedNote}`);
    element?.scrollIntoView({ block: "center", behavior: "smooth" });
    element?.focus({ preventScroll: true });
  }, [linkedNote, ticket.id]);

  const noteCard = (message: SupportMessage) => (
    <SupportNoteCard
      key={message.id}
      ticketId={ticket.id}
      note={message}
      canChange={
        canManage &&
        (message.author.id === viewerId || Boolean(staff?.canModerateNotes))
      }
      canPin={canManage}
      highlighted={message.id === linkedNote}
      onHandOff={onHandOff}
    />
  );
  const line = (entry: Entry) => {
    if (entry.kind === "reported") {
      return (
        <EventLine
          key="reported"
          icon={<Flag size={14} aria-hidden="true" />}
          at={entry.at}
        >
          <strong>{ticket.requester.name}</strong>{" "}
          {ticket.kind === "problem" ? "reported this" : "sent this"}
          {ticket.pageLabel ? ` from ${ticket.pageLabel}` : ""}
        </EventLine>
      );
    }
    if (entry.kind === "event") {
      return (
        <EventLine
          key={entry.event.id}
          icon={eventIcon(entry.event)}
          at={entry.at}
        >
          {describeEvent(entry.event)}
        </EventLine>
      );
    }
    return entry.message.internal ? (
      noteCard(entry.message)
    ) : (
      <ReplyBubble
        key={entry.message.id}
        ticketId={ticket.id}
        message={entry.message}
        canEdit={canManage && entry.message.author.id === viewerId}
        canDelete={
          canManage &&
          (entry.message.author.id === viewerId ||
            Boolean(staff?.canModerateNotes))
        }
        studentName={ticket.requester.name}
        emailed={ticket.kind === "problem" || ticket.contactAllowed}
      />
    );
  };

  return (
    <>
      {pinned.length > 0 || entries.length > 0 ? (
        <section aria-label="Conversation" className="flex flex-col gap-3.5">
          {pinned.length > 0 ? (
            <ol
              aria-label="Pinned notes"
              className="m-0 flex list-none flex-col gap-2.5 p-0"
            >
              {pinned.map(noteCard)}
            </ol>
          ) : null}
          <ol className="m-0 flex list-none flex-col gap-3.5 p-0">
            {entries.map(line)}
          </ol>
        </section>
      ) : null}
      <Fold
        title="History"
        summary={
          <>
            {steps.length}{" "}
            {steps.length === 1 ? "step," : "steps, the last one"}{" "}
            <TimeAgo value={steps.at(-1)!.at} />
          </>
        }
      >
        <ol className="m-0 flex list-none flex-col gap-2.5 p-0">
          {steps.map(line)}
        </ol>
        <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 text-[0.8125rem] font-medium text-(--text-secondary)">
          <input
            type="checkbox"
            checked={stepsBetween}
            onChange={() => setStepsBetween(!stepsBetween)}
            className="peer sr-only"
          />
          <CheckboxIndicator checked={stepsBetween} />
          Show these steps between the messages
        </label>
      </Fold>
    </>
  );
}

function EventLine({
  icon,
  at,
  children,
}: {
  icon: ReactNode;
  at: string;
  children: ReactNode;
}) {
  return (
    <li className="flex items-center gap-2.5 px-1 text-[0.8rem] text-(--muted) [&_strong]:font-semibold [&_strong]:text-(--text-secondary)">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-(--surface-strong) text-(--muted)">
        {icon}
      </span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {children}
      </span>
      <TimeAgo value={at} className="shrink-0 text-xs" />
    </li>
  );
}

function eventIcon(event: SupportEvent): ReactNode {
  switch (event.type) {
    case "status_changed":
      return event.to ? (
        <StatusIcon status={event.to as SupportTicketStatus} size={14} />
      ) : null;
    case "priority_changed":
      return (
        <PriorityIcon
          priority={(event.to as SupportPriority | null) ?? null}
          size={14}
        />
      );
    case "category_changed":
      return <Tag size={14} aria-hidden="true" />;
    case "note_pinned":
    case "note_unpinned":
      return <PushPin size={14} aria-hidden="true" />;
    case "note_deleted":
      return <Trash size={14} aria-hidden="true" />;
    case "developer_task_made":
      return <Wrench size={14} aria-hidden="true" />;
    default:
      return <UserCircle size={14} aria-hidden="true" />;
  }
}

function statusName(value: string | null): string {
  return value && value in SUPPORT_STATUSES
    ? SUPPORT_STATUSES[value as SupportTicketStatus].staffLabel
    : "—";
}

function describeEvent(event: SupportEvent): ReactNode {
  const actor = <strong>{event.actor.name}</strong>;
  const sameAsActor =
    event.assignee?.id !== null && event.assignee?.id === event.actor.id;
  switch (event.type) {
    case "assigned":
      return (
        <>
          {actor} assigned this to{" "}
          {sameAsActor ? "themselves" : <strong>{event.assignee?.name}</strong>}
        </>
      );
    case "unassigned":
      return (
        <>
          {actor} unassigned{" "}
          {sameAsActor ? "themselves" : <strong>{event.assignee?.name}</strong>}
        </>
      );
    case "status_changed":
      return (
        <>
          {actor} changed status {statusName(event.from)}{" "}
          <ArrowRight
            size={11}
            weight="bold"
            aria-label="to"
            className="inline align-[-1px]"
          />{" "}
          <strong>{statusName(event.to)}</strong>
        </>
      );
    case "priority_changed":
      return event.to ? (
        <>
          {actor} set priority to{" "}
          <strong>
            {QUEUE_PRIORITIES[event.to as SupportPriority]?.label ?? event.to}
          </strong>
        </>
      ) : (
        <>{actor} removed the priority</>
      );
    case "category_changed":
      return (
        <>
          {actor} changed category to{" "}
          <strong>
            {SUPPORT_CATEGORIES[event.to as SupportTicketCategory]?.label ??
              event.to}
          </strong>
        </>
      );
    case "note_pinned":
      return <>{actor} pinned a note</>;
    case "note_unpinned":
      return <>{actor} unpinned a note</>;
    case "note_deleted":
      return <>{actor} deleted a note</>;
    case "developer_task_made":
      return <>{actor} made a developer task</>;
  }
}

/**
 * A message as a bubble: the student's on the left, the team's on the right. A team
 * member's own reply can be edited or deleted (an admin may delete any);
 * a deleted one stays as a line saying so.
 */
function ReplyBubble({
  ticketId,
  message,
  studentName,
  emailed,
  canEdit,
  canDelete,
}: {
  ticketId: string;
  message: SupportMessage;
  studentName: string;
  /** Replies go to the student by email too, not only in the app. */
  emailed: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const action = useSupportMessageAction(ticketId);
  const say = useContext(SaySupport);
  const editWaiting = useEditWaiting(message.id);
  const [mode, setMode] = useState<"view" | "edit" | "delete">(
    canEdit && !message.deletedAt && editWaiting ? "edit" : "view",
  );
  const cardRef = useBackToMenu(mode);
  const fromTeam = message.authorRole === "staff";
  const firstName = studentName.split(" ")[0] || "the student";
  const deleted = Boolean(message.deletedAt);
  const hasMenu = fromTeam && !deleted && (canEdit || canDelete);
  return (
    <li
      ref={cardRef}
      className={`flex flex-col gap-1.5 ${fromTeam ? "items-end" : "items-start"}`}
    >
      <div className="flex min-h-7 max-w-full items-center gap-2 text-xs/4.5 text-(--muted)">
        {hasMenu && mode === "view" ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="More"
              className="relative grid size-7 place-items-center rounded-md text-(--muted) transition-colors after:absolute after:-inset-2 hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
            >
              <DotsThree size={16} weight="bold" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent className="min-w-44">
              {canEdit ? (
                <DropdownMenuItem onClick={() => setMode("edit")}>
                  <PencilSimple size={15} aria-hidden="true" />
                  Edit reply
                </DropdownMenuItem>
              ) : null}
              {canDelete ? (
                <DropdownMenuItem
                  onClick={() => setMode("delete")}
                  className="text-rose-500 data-highlighted:text-rose-500"
                >
                  <Trash size={15} aria-hidden="true" />
                  Delete reply
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <AssigneeAvatar person={message.author} size={20} />
        <span className="min-w-0 truncate font-semibold text-(--text-secondary)">
          {message.author.name}
          <span className="sr-only">
            {fromTeam ? `, sent to ${firstName}` : ", student"}
          </span>
        </span>
        <span className="shrink-0">
          <TimeAgo value={message.createdAt} />
          {message.editedAt && !deleted ? ", edited" : ""}
        </span>
      </div>
      <div
        className={
          mode === "view"
            ? `max-w-[min(340px,92%)] rounded-2xl px-3.5 py-2.5 ${
                fromTeam
                  ? "rounded-tr-sm bg-[color-mix(in_srgb,var(--text)_14%,var(--surface))]"
                  : "rounded-tl-sm bg-(--surface-strong)"
              }`
            : `w-full rounded-2xl p-3.5 ${mode === "delete" ? "bg-rose-500/8 ring-1 ring-rose-500/35 ring-inset" : "bg-(--surface-strong)"}`
        }
      >
        {deleted ? (
          <p className="m-0 text-sm/5.5 text-(--muted) italic">
            Message deleted
          </p>
        ) : mode === "edit" ? (
          <SupportMessageEditor
            messageId={message.id}
            content={message.content}
            label="Edit reply"
            saving={action.isPending}
            onSave={(content) =>
              action.mutateAsync({
                type: "edit",
                messageId: message.id,
                content,
              })
            }
            onClose={() => setMode("view")}
          />
        ) : (
          <div className={mode === "delete" ? "opacity-60" : ""}>
            <SupportMessageBody
              content={message.content}
              attachments={message.attachments}
              label={`Message from ${message.author.name}`}
              className="text-sm/5.5! text-(--text)! [overflow-wrap:anywhere]"
            />
          </div>
        )}
        {mode === "delete" ? (
          <SupportDeleteConfirm
            title="Delete this reply?"
            text={`Delete this reply? ${firstName} ${emailed ? "already has it by email" : "may have read it in the app"}. Here it shows as “Message deleted”.`}
            confirmLabel="Delete reply"
            pending={action.isPending}
            onCancel={() => setMode("view")}
            onConfirm={() =>
              void action
                .mutateAsync({ type: "delete", messageId: message.id })
                .then(
                  () => {
                    setMode("view");
                    say("Deleted");
                  },
                  () => undefined,
                )
            }
          />
        ) : null}
        {action.error ? (
          <p role="alert" className="m-0 mt-2 text-xs text-rose-500">
            {action.error.message}
          </p>
        ) : null}
      </div>
    </li>
  );
}
