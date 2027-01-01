import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { LifebuoyIcon as Lifebuoy } from "@phosphor-icons/react/Lifebuoy";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { PaperPlaneTiltIcon as PaperPlaneTilt } from "@phosphor-icons/react/PaperPlaneTilt";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { QuestionIcon as Question } from "@phosphor-icons/react/Question";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import {
  taskCategories,
  VEO_AGENT_LIMITS,
  type TaskPriority,
  type VeoAgentCard as Card,
  type VeoAgentEditRequest,
  type VeoAgentMessageDraft,
  type VeoAgentTaskDraft,
  type VeoAgentTicketDraft,
} from "@veolms/contracts";
import { useEffect, useState } from "react";
import { Link } from "react-router";

import { Button, buttonClassName } from "../../components/Button";
import { getApiError } from "../../lib/api-error";
import { cn } from "../../lib/utils";
import {
  useAnswerVeoAgentCard,
  useCancelVeoAgentCard,
  useConfirmVeoAgentCard,
  useEditVeoAgentCard,
  useRetryVeoAgentCard,
  useUndoVeoAgentCard,
} from "../../services/veo-agent";
import { useTaskTeam } from "../../services/tasks";
import { DueField } from "../../tasks/DueField";
import { dueLabel } from "../../tasks/taskCatalog";
import { taskFieldClasses, taskLabelClasses } from "../../tasks/taskStyles";
import {
  FEEDBACK_CATEGORY_ORDER,
  PROBLEM_CATEGORY_ORDER,
  SUPPORT_CATEGORIES,
} from "../../support/supportCatalog";
import { QUEUE_PRIORITIES } from "../../support/inbox/supportQueueCatalog";
import { SupportSelect } from "../../support/SupportSelect";
import { SplitNote, useBeingJoined } from "./SplitNote";

const PRIORITIES: readonly TaskPriority[] = ["urgent", "high", "medium", "low"];
const NOBODY = "none";
const NO_TICKET = "none";

/** Why a task that names nobody goes where it goes. */
const ASSIGNED_AS = {
  owner: "Owner of this area",
  backup: "Backup, the owner is away",
  nobody: "This area's owner is away or not set",
} as const;

const titleCase = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1);

/** One label and value on the card. */
function Row({
  label,
  children,
  check,
}: {
  label: string;
  children: React.ReactNode;
  /** The agent was not sure of this one. */
  check?: boolean;
}) {
  return (
    <div className="flex items-baseline gap-2 text-[0.84rem]">
      <dt className="w-16 shrink-0 text-(--muted)">{label}</dt>
      <dd className="m-0 min-w-0 flex-1 break-words text-(--text)">
        {children}
        {check ? (
          <span className="ml-1.5 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[0.7rem] font-semibold text-amber-600 [:root[data-theme=dark]_&]:text-amber-300">
            Check
          </span>
        ) : null}
      </dd>
    </div>
  );
}

function Fields({ card, draft }: { card: Card; draft: Card["draft"] }) {
  if (!draft) return null;
  if (draft.kind === "message") {
    const aboutTicket = draft.tickets?.find((one) => one.id === draft.ticketId);
    return (
      <dl className="m-0 flex flex-col gap-1">
        <Row label="To">
          {draft.to.name}
          {draft.to.username ? (
            <span className="text-(--muted)"> @{draft.to.username}</span>
          ) : null}
        </Row>
        <Row label="Message">
          <span className="whitespace-pre-wrap">{draft.text}</span>
        </Row>
        {aboutTicket ? (
          <Row label="About">
            #{aboutTicket.number} {aboutTicket.title}
          </Row>
        ) : null}
      </dl>
    );
  }
  if (draft.kind === "ticket" && draft.target) {
    return (
      <dl className="m-0 flex flex-col gap-1">
        <Row label="Message">
          <span className="whitespace-pre-wrap">{draft.content}</span>
        </Row>
        {draft.attachmentCount > 0 ? (
          <Row label="Files">{draft.attachmentCount} attached</Row>
        ) : null}
      </dl>
    );
  }
  if (draft.kind === "task") {
    return (
      <dl className="m-0 flex flex-col gap-1">
        <Row label="For" check={draft.unsure.includes("assignee")}>
          {draft.assignee?.name ?? "Nobody yet"}
          {draft.assignedAs ? (
            <span className="text-(--muted)">
              {" "}
              · {ASSIGNED_AS[draft.assignedAs]}
            </span>
          ) : null}
        </Row>
        <Row label="Type" check={draft.unsure.includes("category")}>
          {titleCase(draft.category)}
        </Row>
        <Row label="Priority" check={draft.unsure.includes("priority")}>
          {QUEUE_PRIORITIES[draft.priority].label}
        </Row>
        <Row label="Due" check={draft.unsure.includes("dueOn")}>
          {draft.dueOn ? dueLabel(draft.dueOn) : "No date"}
        </Row>
        {draft.attachmentCount > 0 ? (
          <Row label="Files">
            {draft.attachmentCount} attached
            {card.state === "pending" ? " (they come with it)" : ""}
          </Row>
        ) : null}
      </dl>
    );
  }
  return (
    <dl className="m-0 flex flex-col gap-1">
      {draft.summary ? <Row label="Summary">{draft.summary}</Row> : null}
      <Row label="Type" check={draft.unsure.includes("category")}>
        {SUPPORT_CATEGORIES[draft.category].label}
      </Row>
      {draft.priority ? (
        <Row label="Priority" check={draft.unsure.includes("priority")}>
          {QUEUE_PRIORITIES[draft.priority].label}
        </Row>
      ) : null}
      {draft.routing ? (
        <Row label="Goes to">
          {draft.routing.name}
          <span className="text-(--muted)"> · {draft.routing.reason}</span>
        </Row>
      ) : null}
      {draft.attachmentCount > 0 ? (
        <Row label="Files">{draft.attachmentCount} attached</Row>
      ) : null}
      {draft.pageLabel ? <Row label="Page">{draft.pageLabel}</Row> : null}
    </dl>
  );
}

/** Change a card before it is made: only what the person touches is sent. */
function EditForm({
  card,
  draft,
  onSave,
  onCancel,
  saving,
}: {
  card: Card;
  draft: VeoAgentTaskDraft | VeoAgentTicketDraft;
  onSave: (body: VeoAgentEditRequest) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const isTask = draft.kind === "task";
  // Words for a ticket that is there: it keeps its type.
  const wordsOnly = !isTask && draft.target !== undefined;
  const team = useTaskTeam(isTask);
  const [title, setTitle] = useState(isTask ? draft.title : "");
  const [description, setDescription] = useState(
    isTask ? draft.description : draft.content,
  );
  const [category, setCategory] = useState<string>(draft.category);
  const [priority, setPriority] = useState<TaskPriority>(
    draft.priority ?? "medium",
  );
  const [assignee, setAssignee] = useState(
    isTask ? (draft.assignee?.id ?? NOBODY) : NOBODY,
  );
  const [dueOn, setDueOn] = useState(isTask ? (draft.dueOn ?? "") : "");

  const categoryOptions = isTask
    ? taskCategories.map((one) => [one, titleCase(one)] as const)
    : // Every type, problems first: picking one of the other kind turns a
      // report into feedback, or back.
      [...PROBLEM_CATEGORY_ORDER, ...FEEDBACK_CATEGORY_ORDER].map(
        (one) => [one, SUPPORT_CATEGORIES[one].label] as const,
      );
  // Feedback has no priority.
  const showPriority =
    !wordsOnly &&
    draft.priority !== null &&
    (isTask ||
      (PROBLEM_CATEGORY_ORDER as readonly string[]).includes(category));

  const save = () => {
    const body: VeoAgentEditRequest = {};
    if (isTask && title.trim() && title.trim() !== draft.title)
      body.title = title.trim();
    const text = isTask ? draft.description : draft.content;
    if (description !== text) body.description = description;
    if (category !== draft.category)
      body.category = category as VeoAgentEditRequest["category"];
    if (showPriority && priority !== draft.priority) body.priority = priority;
    if (isTask) {
      const was = draft.assignee?.id ?? NOBODY;
      if (assignee !== was)
        body.assigneeId = assignee === NOBODY ? null : assignee;
      if (dueOn !== (draft.dueOn ?? "")) body.dueOn = dueOn || null;
    }
    if (Object.keys(body).length === 0) onCancel();
    else onSave(body);
  };

  const field = `${card.id}-edit`;
  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      {isTask ? (
        <label className="flex flex-col gap-1">
          <span className={taskLabelClasses}>Title</span>
          <input
            id={`${field}-title`}
            value={title}
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
            className={taskFieldClasses}
          />
        </label>
      ) : null}
      <label className="flex flex-col gap-1">
        <span className={taskLabelClasses}>
          {isTask ? "Details" : wordsOnly ? "Message" : "What happened"}
        </span>
        <textarea
          value={description}
          rows={3}
          onChange={(event) => setDescription(event.target.value)}
          className={cn(taskFieldClasses, "h-auto min-h-20 resize-y py-2.5")}
        />
      </label>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {wordsOnly ? null : (
          <div className="flex flex-col gap-1">
            <span className={taskLabelClasses}>Type</span>
            <SupportSelect
              value={category}
              onValueChange={setCategory}
              options={categoryOptions}
              ariaLabel="Type"
            />
          </div>
        )}
        {showPriority ? (
          <div className="flex flex-col gap-1">
            <span className={taskLabelClasses}>Priority</span>
            <SupportSelect
              value={priority}
              onValueChange={(value) => setPriority(value as TaskPriority)}
              options={PRIORITIES.map(
                (one) => [one, QUEUE_PRIORITIES[one].label] as const,
              )}
              ariaLabel="Priority"
            />
          </div>
        ) : null}
        {isTask ? (
          <>
            <div className="flex flex-col gap-1">
              <span className={taskLabelClasses}>For</span>
              <SupportSelect
                value={assignee}
                onValueChange={setAssignee}
                options={[
                  [NOBODY, "Nobody yet"] as const,
                  ...(team.data?.people ?? []).map(
                    (person) => [person.id, person.name] as const,
                  ),
                  // Until the team loads, the draft's person still has a name.
                  ...(draft.assignee &&
                  !team.data?.people.some(
                    (one) => one.id === draft.assignee?.id,
                  )
                    ? [[draft.assignee.id, draft.assignee.name] as const]
                    : []),
                ]}
                searchable
                ariaLabel="For"
              />
            </div>
            <DueField
              value={dueOn || null}
              onChange={(day) => setDueOn(day ?? "")}
            />
          </>
        ) : null}
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="quiet" onClick={onCancel}>
          Back
        </Button>
        <Button type="submit" disabled={saving}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** Change the words of a message before it is sent. */
function MessageForm({
  draft,
  onSave,
  onCancel,
  saving,
}: {
  draft: VeoAgentMessageDraft;
  onSave: (body: VeoAgentEditRequest) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const [text, setText] = useState(draft.text);
  return (
    <form
      className="flex flex-col gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        const next = text.trim();
        if (next === draft.text) onCancel();
        else onSave({ description: next });
      }}
    >
      <label className="flex flex-col gap-1">
        <span className={taskLabelClasses}>Message to {draft.to.name}</span>
        <textarea
          value={text}
          rows={3}
          maxLength={VEO_AGENT_LIMITS.messageMax}
          onChange={(event) => setText(event.target.value)}
          className={cn(taskFieldClasses, "h-auto min-h-20 resize-y py-2.5")}
        />
      </label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="quiet" onClick={onCancel}>
          Back
        </Button>
        <Button type="submit" disabled={saving || !text.trim()}>
          Save
        </Button>
      </div>
    </form>
  );
}

/** Undo is offered until this moment; the card then stops offering it. */
function useBefore(until: string | null): boolean {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const left = new Date(until).getTime() - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), left + 250);
    return () => clearTimeout(timer);
  }, [until]);
  return until !== null && new Date(until).getTime() > now;
}

/**
 * The Veo Agent's answer to one message: what it understood as a card
 * (a task or a support ticket) to Confirm, Edit or Cancel, a question with
 * buttons, or what was made: a task with a link and Undo, a support ticket
 * with a button that opens it. Nothing exists until
 * Confirm; the agent only reads and proposes.
 */
export function VeoAgentCard({
  card,
  paused = false,
  onError,
}: {
  card: Card;
  /** Someone from the team answers here: only Undo works meanwhile. */
  paused?: boolean;
  onError: (message: string) => void;
}) {
  const roomId = card.roomId;
  const confirm = useConfirmVeoAgentCard(roomId);
  const cancel = useCancelVeoAgentCard(roomId);
  const undo = useUndoVeoAgentCard(roomId);
  const retry = useRetryVeoAgentCard(roomId);
  const answer = useAnswerVeoAgentCard(roomId);
  const edit = useEditVeoAgentCard(roomId);
  const [editing, setEditing] = useState(false);
  const canUndo = useBefore(card.undoUntil);
  const joining = useBeingJoined(card);
  const busy =
    joining ||
    (paused && card.state !== "confirmed") ||
    confirm.isPending ||
    cancel.isPending ||
    undo.isPending ||
    retry.isPending ||
    answer.isPending ||
    edit.isPending;
  const fail = (error: unknown) => onError(getApiError(error).message);
  const draft = card.draft;
  const isTicket = draft?.kind === "ticket";
  const isMessage = draft?.kind === "message";
  /** The ticket these words are added to, when it is there already. */
  const target = draft?.kind === "ticket" ? draft.target : undefined;
  const saveEdit = (body: VeoAgentEditRequest) =>
    edit.mutate(
      { cardId: card.id, body },
      { onSuccess: () => setEditing(false), onError: fail },
    );
  const Glyph =
    card.state === "failed"
      ? WarningCircle
      : card.state === "needs_input"
        ? Question
        : isMessage
          ? PaperPlaneTilt
          : isTicket
            ? Lifebuoy
            : ListChecks;
  const heading =
    card.state === "needs_input"
      ? "One question"
      : card.state === "failed"
        ? "Couldn't read this"
        : card.state === "confirmed"
          ? isMessage
            ? "Sent"
            : isTicket
              ? target
                ? `Added to ticket #${target.number}`
                : "Sent to support"
              : "Task created"
          : card.state === "cancelled"
            ? "Cancelled"
            : card.state === "undone"
              ? "Taken back"
              : isMessage
                ? "Message to send"
                : isTicket
                  ? target
                    ? target.reopens
                      ? `Reopen ticket #${target.number}`
                      : `Add to ticket #${target.number}`
                    : draft.category === "idea"
                      ? "Idea to send"
                      : draft.ticketKind === "feedback"
                        ? "Feedback to send"
                        : "Support ticket to send"
                  : "Task to create";

  return (
    <section
      aria-label={heading}
      className="flex w-[min(100%,24rem)] min-w-60 flex-col gap-2.5 py-0.5"
    >
      <header className="flex items-center gap-2">
        <Glyph
          size={18}
          weight="fill"
          aria-hidden="true"
          className={cn(
            "shrink-0",
            card.state === "failed"
              ? "text-rose-500"
              : card.state === "confirmed"
                ? "text-emerald-500"
                : "text-(--accent-ink)",
          )}
        />
        <h3 className="m-0 text-[0.86rem] font-semibold text-(--text)">
          {heading}
        </h3>
      </header>

      <SplitNote card={card} disabled={busy} joining={joining} onError={fail} />

      {card.state === "needs_input" && card.question ? (
        <>
          <p className="m-0 text-[0.9rem] text-(--text)">
            {card.question.text}
          </p>
          {card.question.options.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {card.question.options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    answer.mutate(
                      { cardId: card.id, optionId: option.id },
                      { onError: fail },
                    )
                  }
                  className="cursor-pointer rounded-full border border-(--chat-line) bg-(--chat-in) px-3 py-1.5 text-[0.84rem] text-(--text) hover:bg-(--chat-hover) disabled:cursor-default disabled:opacity-55"
                >
                  {option.label}
                  {option.hint ? (
                    <span className="ml-1 text-(--muted)">{option.hint}</span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : (
            <p className="m-0 text-[0.8rem] text-(--muted)">
              Type your answer below.
            </p>
          )}
          <div>
            <button
              type="button"
              disabled={busy}
              onClick={() => cancel.mutate(card.id, { onError: fail })}
              className="cursor-pointer border-0 bg-transparent p-0 text-[0.8rem] text-(--muted) hover:text-(--text) hover:underline"
            >
              Never mind
            </button>
          </div>
        </>
      ) : null}

      {card.state === "failed" ? (
        <>
          <p className="m-0 text-[0.88rem] text-(--text)">{card.failure}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="quiet"
              disabled={busy}
              onClick={() => retry.mutate(card.id, { onError: fail })}
            >
              <ArrowCounterClockwise size={15} aria-hidden="true" />
              Try again
            </Button>
            <Link
              to={`/support/new?type=problem&veoDraft=${card.id}`}
              className={buttonClassName({ variant: "quiet" })}
            >
              <Lifebuoy size={15} aria-hidden="true" />
              Open support form
            </Link>
          </div>
        </>
      ) : null}

      {draft &&
      (card.state === "pending" ||
        card.state === "confirmed" ||
        card.state === "cancelled" ||
        card.state === "undone") ? (
        <div
          className={cn(
            "flex flex-col gap-2",
            (card.state === "cancelled" || card.state === "undone") &&
              "opacity-60",
          )}
        >
          {draft.kind !== "message" ? (
            <p className="m-0 text-[0.95rem] leading-snug font-semibold break-words text-(--text)">
              {draft.title}
            </p>
          ) : null}
          {editing && card.state === "pending" ? (
            draft.kind === "message" ? (
              <MessageForm
                draft={draft}
                saving={edit.isPending}
                onCancel={() => setEditing(false)}
                onSave={saveEdit}
              />
            ) : (
              <EditForm
                card={card}
                draft={draft}
                saving={edit.isPending}
                onCancel={() => setEditing(false)}
                onSave={saveEdit}
              />
            )
          ) : (
            <Fields card={card} draft={draft} />
          )}
        </div>
      ) : null}

      {card.state === "pending" &&
      draft &&
      draft.kind !== "message" &&
      draft.duplicate &&
      !editing ? (
        <p className="m-0 rounded-lg bg-amber-500/12 px-2.5 py-2 text-[0.82rem] text-(--text)">
          Looks like one that is already open:{" "}
          <Link
            to={draft.duplicate.path}
            className="font-semibold text-(--accent-ink) hover:underline"
          >
            {draft.duplicate.title}
          </Link>
          . You can still create this one.
        </p>
      ) : null}

      {card.state === "pending" && !editing && target?.reopens ? (
        <p className="m-0 text-[0.84rem] text-(--muted)">
          It was resolved. Sending this opens it again.
        </p>
      ) : null}

      {card.state === "pending" &&
      !editing &&
      draft?.kind === "message" &&
      draft.tickets?.length ? (
        <div className="flex flex-col gap-1">
          <span className={taskLabelClasses}>Replies go to</span>
          <SupportSelect
            value={draft.ticketId ?? NO_TICKET}
            disabled={busy}
            onValueChange={(value) =>
              saveEdit({ ticketId: value === NO_TICKET ? null : value })
            }
            options={[
              [NO_TICKET, "No ticket"] as const,
              ...draft.tickets.map(
                (one) => [one.id, `#${one.number} ${one.title}`] as const,
              ),
            ]}
            ariaLabel="Replies go to"
          />
        </div>
      ) : null}

      {card.state === "pending" && !editing ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            disabled={busy}
            onClick={() => confirm.mutate(card, { onError: fail })}
          >
            <CheckCircle size={16} weight="bold" aria-hidden="true" />
            {isMessage
              ? confirm.isPending
                ? "Sending…"
                : "Send"
              : target
                ? confirm.isPending
                  ? "Sending…"
                  : target.reopens
                    ? "Reopen and send"
                    : "Add to ticket"
                : confirm.isPending
                  ? "Creating…"
                  : "Confirm"}
          </Button>
          <Button
            type="button"
            variant="quiet"
            disabled={busy}
            onClick={() => setEditing(true)}
          >
            <PencilSimple size={15} aria-hidden="true" />
            Edit
          </Button>
          {target ? (
            <Button
              type="button"
              variant="quiet"
              disabled={busy}
              onClick={() => saveEdit({ newTicket: true })}
            >
              Different problem
            </Button>
          ) : null}
          <Button
            type="button"
            variant="quiet"
            disabled={busy}
            onClick={() => cancel.mutate(card.id, { onError: fail })}
          >
            Cancel
          </Button>
        </div>
      ) : null}

      {card.state === "confirmed" && draft?.kind === "ticket" ? (
        <p className="m-0 text-[0.84rem] text-(--muted)">
          {target
            ? target.reopens
              ? "It is open again, and the team was told."
              : "The team was told."
            : draft.ticketKind === "problem"
              ? "We'll message you here when it's resolved."
              : `Thanks! Your ${draft.category === "idea" ? "idea" : "feedback"} is with the team for review.`}
        </p>
      ) : null}

      {card.state === "confirmed" && card.result?.leftOutFiles?.length ? (
        <p className="m-0 text-[0.84rem] font-medium break-words text-(--text)">
          Sent without {card.result.leftOutFiles.join(", ")}, which
          couldn&apos;t be added.
        </p>
      ) : null}

      {card.state === "confirmed" && card.result?.kind === "ticket" ? (
        // A ticket the team already has is not taken back from here.
        <div>
          <Link
            to={card.result.path}
            className={buttonClassName({ elevation: "flat" })}
          >
            Open ticket
            {card.result.number ? ` #${card.result.number}` : ""}
          </Link>
        </div>
      ) : card.state === "confirmed" && card.result ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Link
            to={card.result.path}
            className="inline-flex items-center gap-1.5 text-[0.88rem] font-semibold text-(--accent-ink) hover:underline"
          >
            Open task
            {card.result.number ? ` #${card.result.number}` : ""}
          </Link>
          {canUndo ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => undo.mutate(card.id, { onError: fail })}
              className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[0.84rem] text-(--muted) hover:text-(--text) hover:underline disabled:cursor-default"
            >
              <ArrowCounterClockwise size={14} aria-hidden="true" />
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
