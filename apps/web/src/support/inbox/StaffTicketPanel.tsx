import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { useEffect, useRef, useState } from "react";

import { LoadError } from "../../components/LoadError";
import {
  SidePanel,
  SidePanelHeader,
  sidePanelIconButtonClasses,
  type SidePanelStep,
} from "../../components/SidePanel";
import { copyTextToClipboard } from "../../lib/clipboard";
import { useSupportTicket } from "../../services/support";
import { SupportTicketView, useRefreshAfterRead } from "../SupportTicketView";
import { TicketActivity } from "./TicketActivity";
import { TicketProperties, type TicketField } from "./TicketProperties";

export interface StaffTicketPanelProps {
  /** The report or feedback shown; none while nothing is open. */
  ticketId: string | null;
  /** Its reference, shown in the panel's header while it loads. */
  ticketNumber: number | null;
  /** The reports its row stands for, when the same error came several times. */
  repeats: readonly { id: string; number: number }[];
  canManage: boolean;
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
  onClose,
  onReopen,
  step,
}: StaffTicketPanelProps) {
  return (
    <SidePanel
      itemId={ticketId}
      noun="report"
      storageKey="veolms-support-panel-width"
      onClose={onClose}
      onReopen={onReopen}
      step={step}
    >
      {ticketId && (
        <PanelContent
          ticketId={ticketId}
          ticketNumber={ticketNumber}
          canManage={canManage}
        />
      )}
    </SidePanel>
  );
}

/** The header and the ticket below it. */
function PanelContent({
  ticketId,
  ticketNumber,
  canManage,
}: Pick<StaffTicketPanelProps, "ticketNumber" | "canManage"> & {
  ticketId: string;
}) {
  const ticket = useSupportTicket(ticketId, { asStaff: true });
  useRefreshAfterRead(ticket.data);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [openField, setOpenField] = useState<TicketField | null>(null);
  const [copied, setCopied] = useState(false);
  // The next one starts at its top, with no picker open.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    setOpenField(null);
  }, [ticketId]);
  const number = ticket.data?.number ?? ticketNumber;
  const copyLink = async () => {
    const url = new URL(window.location.href);
    url.search = "";
    url.searchParams.set("ticket", ticketId);
    if (await copyTextToClipboard(url.toString())) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SidePanelHeader
        title={
          number ? (
            <>
              {ticket.data?.kind === "feedback" ? "Feedback" : "Reports"}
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
            title={copied ? "Link copied" : "Copy link"}
            className={sidePanelIconButtonClasses}
          >
            {copied ? (
              <Check size={16} weight="bold" aria-hidden="true" />
            ) : (
              <LinkSimple size={16} aria-hidden="true" />
            )}
          </button>
        }
      />

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-5 pb-6 max-sm:px-4"
      >
        {ticket.isPending ? (
          <div className="flex flex-col gap-4" aria-hidden="true">
            <span className="block h-4 w-1/3 rounded bg-(--surface-strong)" />
            <span className="block h-6 w-3/4 rounded bg-(--surface-strong)" />
            <span className="block h-40 rounded-2xl bg-(--surface-strong)" />
          </div>
        ) : !ticket.data ? (
          <LoadError
            subject="this ticket"
            error={ticket.error}
            onRetry={() => void ticket.refetch()}
          />
        ) : (
          <SupportTicketView
            ticket={ticket.data}
            headingLevel={2}
            canReply={canManage}
            staffControls={
              <TicketProperties
                ticket={ticket.data}
                canManage={canManage}
                openField={openField}
                onOpenFieldChange={setOpenField}
              />
            }
            activity={
              <TicketActivity
                ticket={ticket.data}
                canManage={canManage}
                onHandOff={() => setOpenField("assignee")}
              />
            }
          />
        )}
      </div>
    </div>
  );
}
