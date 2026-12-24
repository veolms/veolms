import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { PauseIcon as Pause } from "@phosphor-icons/react/Pause";
import { PencilSimpleIcon as Pencil } from "@phosphor-icons/react/PencilSimple";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import { useState, type ReactNode } from "react";

import { Button } from "../../components/Button";
import type { AutosyncKey } from "../../lib/autosync";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { SendDialog } from "./SendDialog";

/** What can be done with a campaign that is waiting, going out or paused. */
export function CampaignControls({
  status,
  scheduledAt,
  keepTime,
  count,
  note,
  isPending,
  sendingOff = false,
  cancelMakesDraft = false,
  onEdit,
  onSend,
  onPause,
  onResume,
  onCancel,
  children,
}: {
  status: string;
  scheduledAt: string | null;
  /** Where a new time is kept until it is saved. */
  keepTime: AutosyncKey;
  /** Who gets it, for a scheduled one. Undefined while counting. */
  count: number | undefined;
  note?: ReactNode;
  isPending: boolean;
  sendingOff?: boolean;
  /** Cancelling one that is scheduled makes it a draft, not a cancelled one. */
  cancelMakesDraft?: boolean;
  /** Makes a scheduled one a draft again. */
  onEdit: () => void;
  /** At a new time, or now (null). */
  onSend: (sendAt: string | null) => Promise<unknown>;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => Promise<unknown>;
  /** The page's other buttons. */
  children?: ReactNode;
}) {
  const [dialog, setDialog] = useState<"now" | "later" | "cancel" | null>(null);
  const close = () => setDialog(null);
  const scheduled = status === "scheduled";
  const cannotSend = isPending || sendingOff || !count;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {scheduled ? (
        <>
          <Button variant="quiet" disabled={isPending} onClick={onEdit}>
            <Pencil size={16} />
            Edit
          </Button>
          <Button
            variant="quiet"
            disabled={cannotSend}
            onClick={() => setDialog("later")}
          >
            <CalendarBlank size={16} />
            Change time
          </Button>
          <Button disabled={cannotSend} onClick={() => setDialog("now")}>
            <Send size={16} weight="bold" />
            Send now
          </Button>
        </>
      ) : null}
      {status === "sending" ? (
        <Button variant="quiet" disabled={isPending} onClick={onPause}>
          <Pause size={16} />
          Pause
        </Button>
      ) : null}
      {status === "paused" ? (
        <Button disabled={isPending} onClick={onResume}>
          <Play size={16} />
          Resume
        </Button>
      ) : null}
      {scheduled || status === "sending" || status === "paused" ? (
        <Button
          variant="dangerOutline"
          disabled={isPending}
          onClick={() => setDialog("cancel")}
        >
          <XCircle size={16} />
          Cancel
        </Button>
      ) : null}
      {children}

      {(dialog === "now" || dialog === "later") && count ? (
        <SendDialog
          later={dialog === "later"}
          scheduledAt={scheduledAt}
          keep={dialog === "later" ? keepTime : undefined}
          count={count}
          note={note}
          isPending={isPending}
          error=""
          onClose={close}
          onConfirm={(sendAt) => void onSend(sendAt).finally(close)}
        />
      ) : null}
      <ConfirmActionModal
        id="campaign-cancel"
        isOpen={dialog === "cancel"}
        isPending={isPending}
        onClose={close}
        onConfirm={() => void onCancel().finally(close)}
        icon={XCircle}
        tone="danger"
        title="Cancel this campaign?"
        description={
          scheduled
            ? cancelMakesDraft
              ? "Nobody gets it. It goes back to your drafts."
              : "Nobody gets it. You can duplicate it later."
            : "People still waiting won’t get it. Messages already sent stay sent."
        }
        cancelLabel="Keep it"
        confirmLabel="Cancel campaign"
        pendingLabel="Cancelling…"
      />
    </div>
  );
}
