import { CellSignalHighIcon as CellSignalHigh } from "@phosphor-icons/react/CellSignalHigh";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import type {
  SupportAdminTicketSummary,
  SupportTicketValues,
} from "@veolms/contracts/support";
import { memo, useState, type ReactNode } from "react";

import {
  openRowLineClasses,
  PanelRowArrow,
  PanelRowButton,
} from "../../components/PanelRowButton";
import { TimeAgo } from "../../components/TimeAgo";
import { DiscussionAvatar } from "../../learning/DiscussionAvatar";
import {
  RatingFace,
  SUPPORT_CATEGORIES,
  SUPPORT_RATINGS,
  SUPPORT_STATUSES,
} from "../supportCatalog";
import { PropertyPicker, type PickerOption } from "./PropertyPicker";
import {
  AssigneeAvatar,
  clearMutedClasses,
  NO_PRIORITY,
  PriorityIcon,
  QUEUE_PRIORITIES,
  StatusIcon,
} from "./supportQueueCatalog";
import {
  CategoryIcon,
  UNASSIGNED,
  type TicketFieldOptions,
} from "./useTicketFieldOptions";

/** One change made in a row: what to send, and what it says and undoes. */
export interface RowChange {
  body: SupportTicketValues;
  undo: SupportTicketValues;
  /** "Status: Resolved" */
  said: string;
}

const valueClasses =
  "relative inline-flex min-h-7.5 max-w-full min-w-0 items-center gap-2 px-1.75 text-sm/5.5! group-data-narrow/support:min-h-10";
/** The same place, with a soft box around it while it is pointed at; its quiet words are clearer on that box. */
const valueButtonClasses = `${valueClasses} group-data-narrow/support:min-w-10 rounded-lg transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:opacity-60 data-popup-open:bg-(--hover) [&:is(:hover,[data-popup-open])>*]:[--muted:var(--text-secondary)]`;

/**
 * One report or feedback in the team's list: who and when, the whole
 * message, and where it stands. Its values can be changed here; a press
 * anywhere else opens it.
 */
export const TicketRow = memo(function TicketRow({
  ticket,
  open,
  options,
  canManage,
  busy,
  onOpen,
  onChange,
}: {
  ticket: SupportAdminTicketSummary;
  open: boolean;
  options: TicketFieldOptions;
  canManage: boolean;
  busy: boolean;
  /** None when the open one is pressed again: it closes. */
  onOpen: (ticketId: string | null) => void;
  onChange: (ticket: SupportAdminTicketSummary, change: RowChange) => void;
}) {
  const rating = SUPPORT_RATINGS.find((item) => item.value === ticket.rating);
  const text = ticket.snippet || ticket.title;
  const times = ticket.repeats?.length ?? 0;
  const message =
    times > 1 ? `${text.replace(/\.$/u, "")}, sent ${times} times` : text;
  const priority = ticket.priority ?? NO_PRIORITY;
  const status = SUPPORT_STATUSES[ticket.status].staffLabel;
  const category = SUPPORT_CATEGORIES[ticket.category];
  const helper = ticket.assignee ? ticket.assignee.name : "Not assigned";
  const field = { canManage, busy };

  return (
    <li
      data-open={open ? "" : undefined}
      // `item-look` only marks the row for the panel; its line and tint are off.
      className={`item-look relative grid grid-cols-[44px_132px_minmax(0,1fr)_52px] gap-x-4.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-5.5 pt-4 pb-3 first:border-t-0 hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] data-open:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] @max-[860px]/support:grid-cols-[44px_104px_minmax(0,1fr)_52px] @max-[860px]/support:gap-x-3.5 @max-[860px]/support:px-4.5 group-data-narrow/support:grid-cols-[44px_minmax(0,1fr)_28px] group-data-narrow/support:px-4 group-data-narrow/support:pb-2.25 ${openRowLineClasses} ${open ? clearMutedClasses : ""}`}
    >
      {ticket.unread ? (
        <span
          className="absolute top-8.5 left-2 size-1.75 rounded-full bg-(--text) group-data-narrow/support:left-1.5"
          role="img"
          aria-label="New"
        />
      ) : null}
      <DiscussionAvatar
        src={ticket.requester.avatarUrl}
        className="size-11"
        loading="lazy"
      />
      <div className="min-w-0">
        <p
          className={`m-0 truncate text-base/6.25 text-(--text) ${ticket.unread ? "font-extrabold" : "font-semibold"}`}
          title={ticket.requester.name}
        >
          <PanelRowButton
            open={open}
            onOpen={() => onOpen(open ? null : ticket.id)}
          >
            {ticket.requester.name}
            <span className="sr-only">: {ticket.snippet.slice(0, 120)}</span>
          </PanelRowButton>
        </p>
        <p className="m-0 truncate text-sm/5.5 text-(--muted)">
          <TimeAgo value={ticket.createdAt} />
        </p>
      </div>
      <div className="min-w-0 group-data-narrow/support:col-span-full group-data-narrow/support:row-start-2 group-data-narrow/support:mt-2.5">
        <p
          dir="auto"
          className={`m-0 line-clamp-8 max-w-[84ch] text-base/6.25 [overflow-wrap:anywhere] group-data-narrow/support:line-clamp-12 ${ticket.unread ? "font-semibold text-(--text)" : "font-medium text-(--text-secondary)"}`}
        >
          {message}
        </p>
        <div className="mt-1.75 -ml-1.75 flex flex-wrap items-center gap-x-2.5 gap-y-1 group-data-narrow/support:mt-0.5 group-data-narrow/support:gap-y-0">
          <RowField
            {...field}
            name="Status"
            valueName={status}
            value={ticket.status}
            options={options.status}
            heading="Where is this now?"
            onSelect={(next) =>
              onChange(ticket, {
                body: { status: next },
                undo: { status: ticket.status },
                said: `Status: ${SUPPORT_STATUSES[next].staffLabel}`,
              })
            }
          >
            <StatusIcon status={ticket.status} size={16} />
            <span className="truncate font-medium text-(--text)">{status}</span>
          </RowField>
          {rating ? (
            <span className={`${valueClasses} text-(--muted)`}>
              <span className="shrink-0" style={{ color: rating.color }}>
                <RatingFace rating={rating.value} size={17} />
              </span>
              {rating.label}
            </span>
          ) : null}
          {/* Together on one line: the priority's bars never stand alone. */}
          <div className="flex max-w-full items-center gap-x-2.5">
            <RowField
              {...field}
              name={ticket.kind === "problem" ? "Category" : "Type"}
              valueName={category.label}
              value={ticket.category}
              options={options.category}
              heading="What is it about?"
              onSelect={(next) =>
                onChange(ticket, {
                  body: { category: next },
                  undo: { category: ticket.category },
                  said: `${ticket.kind === "problem" ? "Category" : "Type"}: ${SUPPORT_CATEGORIES[next].label}`,
                })
              }
            >
              <CategoryIcon category={ticket.category} />
              <span className="truncate text-(--muted)">{category.short}</span>
            </RowField>
            {canManage || ticket.priority ? (
              <RowField
                {...field}
                name="Priority"
                valueName={QUEUE_PRIORITIES[priority].label}
                value={priority}
                options={options.priority}
                heading="How urgent is it?"
                onSelect={(next) =>
                  onChange(ticket, {
                    body: { priority: next === NO_PRIORITY ? null : next },
                    undo: { priority: ticket.priority },
                    said: `Priority: ${QUEUE_PRIORITIES[next].label}`,
                  })
                }
              >
                {ticket.priority ? (
                  <>
                    <PriorityIcon priority={ticket.priority} size={16} />
                    <span className={QUEUE_PRIORITIES[ticket.priority].tone}>
                      {QUEUE_PRIORITIES[ticket.priority].label}
                    </span>
                  </>
                ) : (
                  <CellSignalHigh
                    size={16}
                    weight="bold"
                    aria-hidden="true"
                    className="text-(--muted) opacity-75"
                  />
                )}
              </RowField>
            ) : null}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between self-center group-data-narrow/support:col-start-3 group-data-narrow/support:row-start-1">
        <RowField
          {...field}
          name="Assignee"
          valueName={helper}
          value={ticket.assignee?.id ?? UNASSIGNED}
          options={options.assignee}
          heading={
            ticket.kind === "problem"
              ? "Who handles this report?"
              : "Who handles this feedback?"
          }
          footer="The person you pick gets an email and a note in the app."
          align="end"
          className="relative -m-1.5 grid size-10 place-items-center rounded-full transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:opacity-60 data-popup-open:bg-(--hover)"
          onSelect={(next) =>
            onChange(ticket, {
              body: { assigneeId: next === UNASSIGNED ? null : next },
              undo: { assigneeId: ticket.assignee?.id ?? null },
              said: `Assignee: ${options.assignee.find((option) => option.value === next)?.label ?? "changed"}`,
            })
          }
        >
          <span title={helper} className="grid size-7 place-items-center">
            {ticket.assignee ? (
              <AssigneeAvatar person={ticket.assignee} size={28} />
            ) : (
              <UserPlus
                size={19}
                weight="bold"
                aria-hidden="true"
                className="text-(--muted)"
              />
            )}
          </span>
        </RowField>
        {/* The narrow list has no room for it. */}
        <span className="contents group-data-narrow/support:hidden">
          <PanelRowArrow />
        </span>
      </div>
    </li>
  );
});

/** A value of the row: its menu for who may change it, else only the value. */
function RowField<Value extends string>({
  name,
  valueName,
  value,
  options,
  heading,
  footer,
  align,
  className = valueButtonClasses,
  canManage,
  busy,
  onSelect,
  children,
}: {
  name: string;
  valueName: string;
  value: Value;
  options: readonly PickerOption<Value>[];
  heading: string;
  footer?: ReactNode;
  align?: "start" | "end";
  className?: string;
  canManage: boolean;
  busy: boolean;
  onSelect: (value: Value) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (!canManage) {
    return (
      <span className={className === valueButtonClasses ? valueClasses : ""}>
        <span className="sr-only">
          {name}: {valueName}
        </span>
        <span aria-hidden="true" className="contents">
          {children}
        </span>
      </span>
    );
  }
  return (
    <PropertyPicker
      label={`${name}: ${valueName}`}
      value={value}
      options={options}
      onSelect={onSelect}
      open={open}
      onOpenChange={setOpen}
      trigger={children}
      heading={heading}
      footer={footer}
      align={align}
      searchPlaceholder={`Find in ${name.toLowerCase()}`}
      triggerClassName={className}
      disabled={busy}
    />
  );
}
