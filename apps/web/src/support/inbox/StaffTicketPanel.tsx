import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import type { SupportTicketDetail } from "@veolms/contracts/support";
import { useContext, useEffect, useRef, useState } from "react";

import { shortId } from "../../components/addressIds";
import { LoadError } from "../../components/LoadError";
import {
  SidePanel,
  SidePanelHeader,
  sidePanelIconButtonClasses,
  type SidePanelStep,
} from "../../components/SidePanel";
import { copyTextToClipboard } from "../../lib/clipboard";
import { useSupportTicket } from "../../services/support";
import { useAuthStore } from "../../store/auth.store";
import { useRefreshAfterRead } from "../SupportTicketView";
import { SaySupport } from "./ListNotice";
import { StaffReplyBox } from "./StaffReplyBox";
import { StaffTicketView } from "./StaffTicketView";
import type { TicketField } from "./TicketProperties";
import type { RowChange } from "./TicketRow";

export interface StaffTicketPanelProps {
  /** The report or feedback shown; none while nothing is open. */
  ticketId: string | null;
  /** Its reference, shown in the panel's header while it loads. */
  ticketNumber: number | null;
  /**
   * The reports its row stands for, when the same error came several times.
   * Undefined when it is in no row of the list.
   */
  repeats: readonly { id: string; number: number }[] | undefined;
  canManage: boolean;
  /** A change is being saved. */
  busy: boolean;
  onChange: (
    ticket: SupportTicketDetail & Pick<StaffTicketPanelProps, "repeats">,
    change: RowChange,
    onRepeatsRefused: () => void,
  ) => void;
  onClose: () => void;
  /** Shows this one again (the last one shown). */
  onReopen: (ticketId: string) => void;
  step: SidePanelStep;
}

/** The report or feedback opened from Support, beside the list. */
export function StaffTicketPanel({
  ticketId,
  ticketNumber,
  repeats,
  canManage,
  busy,
  onChange,
  onClose,
  onReopen,
  step,
}: StaffTicketPanelProps) {
  // The reports of its row go on changing together after the row left the
  // list, until the server says that they are no longer one row.
  const [kept, setKept] = useState(repeats);
  const [refused, setRefused] = useState<typeof repeats>();
  if (repeats && repeats !== kept) setKept(repeats);
  const group =
    repeats ??
    (kept !== refused && kept?.some(({ id }) => id === ticketId)
      ? kept
      : undefined);
  return (
    <SidePanel
      itemId={ticketId}
      noun="report"
      storageKey="veolms-support-panel-width"
      onTablet="narrow"
      onClose={onClose}
      onReopen={onReopen}
      step={step}
    >
      {ticketId && (
        <PanelContent
          ticketId={ticketId}
          ticketNumber={ticketNumber}
          group={group}
          onGroupRefused={() => setRefused(group)}
          canManage={canManage}
          busy={busy}
          onChange={onChange}
          onOpenRepeat={onReopen}
        />
      )}
    </SidePanel>
  );
}

/** The header and the ticket below it. */
function PanelContent({
  ticketId,
  ticketNumber,
  group,
  onGroupRefused,
  canManage,
  busy,
  onChange,
  onOpenRepeat,
}: Pick<
  StaffTicketPanelProps,
  "ticketNumber" | "canManage" | "busy" | "onChange"
> & {
  ticketId: string;
  group: StaffTicketPanelProps["repeats"];
  onGroupRefused: () => void;
  onOpenRepeat: (ticketId: string) => void;
}) {
  const ticket = useSupportTicket(ticketId, { asStaff: true });
  // One that anybody wrote in is a row of its own.
  const repeats = group && ticket.data?.messages.length ? [] : group;
  const viewerId = useAuthStore((state) => state.user?.id);
  useRefreshAfterRead(ticket.data);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [openField, setOpenField] = useState<TicketField | null>(null);
  const say = useContext(SaySupport);
  // The next one starts at its top, with no picker open.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    setOpenField(null);
  }, [ticketId]);
  const number = ticket.data?.number ?? ticketNumber;
  const copyLink = async () => {
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("ticket", shortId(ticketId));
    if (await copyTextToClipboard(url.toString())) say("Link copied");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SidePanelHeader
        title={
          number ? (
            <>
              {ticket.data?.kind === "feedback" ? "Feedback" : "Support"}
              <span aria-hidden="true"> / </span>
              <span className="font-mono font-semibold text-(--text-secondary)">
                #{number}
              </span>
            </>
          ) : null
        }
        actions={
          <button
            type="button"
            onClick={() => void copyLink()}
            aria-label="Copy link"
            title="Copy link"
            className={sidePanelIconButtonClasses}
          >
            <LinkSimple size={16} aria-hidden="true" />
          </button>
        }
      />

      <div
        ref={scrollRef}
        data-open-report=""
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4.5 pb-5 max-sm:px-4"
      >
        {ticket.isPending ? (
          <div className="flex flex-col gap-4" aria-hidden="true">
            <span className="block h-40 rounded-2xl bg-(--surface-strong)" />
            <span className="block h-11 w-3/5 rounded-xl bg-(--surface-strong)" />
            <span className="block h-22 rounded-xl bg-(--surface-strong)" />
          </div>
        ) : !ticket.data ? (
          <LoadError
            subject="this ticket"
            error={ticket.error}
            onRetry={() => void ticket.refetch()}
          />
        ) : (
          <StaffTicketView
            key={ticket.data.id}
            ticket={ticket.data}
            repeats={repeats ?? []}
            canManage={canManage}
            busy={busy}
            onChange={(change) =>
              onChange({ ...ticket.data, repeats }, change, onGroupRefused)
            }
            openField={openField}
            onOpenFieldChange={setOpenField}
            onOpenRepeat={onOpenRepeat}
          />
        )}
      </div>
      {ticket.data ? (
        <StaffReplyBox
          key={`${viewerId}:${ticket.data.id}`}
          ticket={ticket.data}
          repeats={repeats}
          onRepeatsRefused={onGroupRefused}
          canReply={canManage}
        />
      ) : null}
    </div>
  );
}
