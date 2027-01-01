import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import type { SupportTicketDetail } from "@veolms/contracts/support";
import { useEffect, type ComponentProps, type ReactNode } from "react";
import { Link } from "react-router";

import { useSupportTeam } from "../../services/support";
import { useAuthStore } from "../../store/auth.store";
import { SUPPORT_CATEGORIES, SUPPORT_STATUSES } from "../supportCatalog";
import { PropertyPicker } from "./PropertyPicker";
import type { RowChange } from "./TicketRow";
import {
  AssigneeAvatar,
  NO_PRIORITY,
  PriorityIcon,
  QUEUE_PRIORITIES,
  StatusIcon,
} from "./supportQueueCatalog";
import {
  CategoryIcon,
  UNASSIGNED,
  useTicketFieldOptions,
} from "./useTicketFieldOptions";

export type TicketField = "status" | "assignee" | "priority" | "category";
type Field = TicketField;

/** Keys that open a field's picker while the panel is shown. */
const FIELD_KEYS: Record<string, Field> = {
  s: "status",
  a: "assignee",
  p: "priority",
  c: "category",
};

/**
 * The ticket's Properties, each a picker: Status (S), Assignee (A),
 * Priority (P) and Category (C). They stay in sight while the rest scrolls.
 * Plain words without support.manage.
 */
export function TicketProperties({
  ticket,
  canManage,
  openField,
  onOpenFieldChange: setOpenField,
  busy,
  onChange,
}: {
  ticket: SupportTicketDetail;
  canManage: boolean;
  /** The picker open now; kept by the panel so a note's "Hand off to…" can open Assignee. */
  openField: TicketField | null;
  onOpenFieldChange: (field: TicketField | null) => void;
  /** A change is being saved. */
  busy: boolean;
  onChange: (change: RowChange) => void;
}) {
  const team = useSupportTeam(canManage);
  const viewerId = useAuthStore((state) => state.user?.id);
  const staff = ticket.staff;
  const isProblem = ticket.kind === "problem";

  // S, A, P and C open their picker; left to fields, menus and dialogs.
  useEffect(() => {
    if (!canManage) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey) return;
      if (event.metaKey || event.shiftKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          "input, textarea, select, [contenteditable=true], .cm-editor, [role=menu], [role=listbox], [role=dialog]",
        ) ||
        document.querySelector("dialog[open], [role=alertdialog]")
      )
        return;
      const field = FIELD_KEYS[event.key.toLowerCase()];
      if (!field) return;
      event.preventDefault();
      setOpenField(field);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canManage, setOpenField]);

  const options = useTicketFieldOptions(ticket.kind, team.data?.members);
  // Someone assigned who has since left the team still shows as assigned.
  const assignee = staff?.assignee ?? null;
  const priority = staff?.priority ?? null;
  const category = SUPPORT_CATEGORIES[ticket.category];
  const pickerProps = (field: Field) => ({
    canManage,
    open: openField === field,
    onOpenChange: (next: boolean) => setOpenField(next ? field : null),
    busy,
  });

  return (
    <section
      aria-label="Properties"
      className="sticky -top-4.5 z-2 -mx-5 -my-2 bg-(--panel-ground,var(--surface)) px-5 py-2 max-sm:-mx-4 max-sm:px-4"
    >
      <div className="grid grid-cols-2 gap-2.5">
        <Property
          label={`Status: ${SUPPORT_STATUSES[ticket.status].staffLabel}`}
          value={ticket.status}
          options={options.status}
          onSelect={(status) =>
            onChange({ body: { status }, undo: { status: ticket.status } })
          }
          heading="Where is this now?"
          searchPlaceholder="Change status…"
          shortcutKey="S"
          trigger={
            <Chip icon={<StatusIcon status={ticket.status} size={16} />}>
              {SUPPORT_STATUSES[ticket.status].staffLabel}
            </Chip>
          }
          footer="Changes are kept in History, for the team only."
          {...pickerProps("status")}
        />
        <Property
          label={`Assignee: ${assignee?.name ?? "nobody"}`}
          value={assignee?.id ?? UNASSIGNED}
          options={options.assignee}
          onSelect={(id) =>
            onChange({
              body: { assigneeId: id === UNASSIGNED ? null : id },
              undo: { assigneeId: assignee?.id ?? null },
            })
          }
          heading={
            isProblem
              ? "Who handles this report?"
              : "Who handles this feedback?"
          }
          searchPlaceholder="Assign to…"
          shortcutKey="A"
          trigger={
            <Chip icon={<AssigneeAvatar person={assignee} size={20} />}>
              {!assignee
                ? "Not assigned"
                : assignee.id === viewerId
                  ? "Assigned to you"
                  : `Assigned to ${assignee.name.split(" ")[0]}`}
            </Chip>
          }
          footer={
            <>
              <EnvelopeSimple size={13} aria-hidden="true" />
              <span className="flex-1">
                The person you pick gets an email and a note in the app.
              </span>
              <Link
                to="/team"
                className="font-semibold text-(--accent-ink,var(--accent)) hover:underline"
              >
                Manage team
              </Link>
            </>
          }
          {...pickerProps("assignee")}
        />
        <Property
          label={`Priority: ${QUEUE_PRIORITIES[priority ?? NO_PRIORITY].label}`}
          value={staff?.priority ?? NO_PRIORITY}
          options={options.priority}
          onSelect={(next) =>
            onChange({
              body: { priority: next === NO_PRIORITY ? null : next },
              undo: { priority },
            })
          }
          heading="How urgent is it?"
          searchPlaceholder="Set priority…"
          shortcutKey="P"
          trigger={
            <Chip icon={<PriorityIcon priority={priority} size={16} />}>
              {priority
                ? `${QUEUE_PRIORITIES[priority].label} priority`
                : QUEUE_PRIORITIES[NO_PRIORITY].label}
            </Chip>
          }
          {...pickerProps("priority")}
        />
        <Property
          label={`${isProblem ? "Category" : "Type"}: ${category.label}`}
          value={ticket.category}
          options={options.category}
          onSelect={(next) =>
            onChange({
              body: { category: next },
              undo: { category: ticket.category },
            })
          }
          heading="What is it about?"
          searchPlaceholder="Change category…"
          shortcutKey="C"
          trigger={
            <Chip icon={<CategoryIcon category={ticket.category} />}>
              {category.short}
            </Chip>
          }
          {...pickerProps("category")}
        />
      </div>
    </section>
  );
}

const chipClasses =
  "flex h-10 w-full min-w-0 items-center gap-2 rounded-xl bg-(--surface-strong) px-2.5 text-left text-[0.8125rem]! font-semibold! text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) aria-disabled:opacity-60 data-popup-open:bg-(--hover) max-[780px]:h-11";

/** One value: a button that opens its picker, or plain words for who may only read. */
function Property<Value extends string>({
  canManage,
  ...picker
}: ComponentProps<typeof PropertyPicker<Value>> & { canManage: boolean }) {
  if (!canManage) {
    return (
      <span className="flex min-h-7 min-w-0 items-center gap-2 text-[0.8125rem] font-semibold text-(--text)">
        <span className="sr-only">{picker.label}</span>
        <span aria-hidden="true" className="contents">
          {picker.trigger}
        </span>
      </span>
    );
  }
  return (
    <PropertyPicker
      {...picker}
      triggerClassName={chipClasses}
      trigger={
        <>
          {picker.trigger}
          <CaretDown
            size={13}
            aria-hidden="true"
            className="shrink-0 text-(--muted)"
          />
        </>
      }
    />
  );
}

/** What a value shows: its sign and its words, on two lines where one is too short. */
function Chip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <>
      {icon}
      <span className="line-clamp-2 min-w-0 flex-1 leading-4 wrap-break-word">
        {children}
      </span>
    </>
  );
}
