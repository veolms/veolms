import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import type { ReactNode } from "react";

import type { AutosyncKey } from "../../lib/autosync";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { ThemedDateTimePicker } from "../../ThemedDateTimePicker";
import { fieldClass } from "../../workshops/workshopHelpers";
import { FieldLabel } from "../marketingUi";
import { peopleCount } from "../people/peopleWords";
import { useSendTime } from "./useSendTime";

/** The last question before a campaign goes out, or its new time. */
export function SendDialog({
  later,
  scheduledAt,
  keep,
  count,
  note,
  isPending,
  error,
  onClose,
  onConfirm,
}: {
  later: boolean;
  /** The time it has now, when that is being changed. */
  scheduledAt?: string | null;
  /** Where a new time is kept until it is saved. */
  keep?: AutosyncKey;
  count: number;
  note?: ReactNode;
  isPending: boolean;
  error: string;
  onClose: () => void;
  /** The time chosen, or null for now. */
  onConfirm: (sendAt: string | null) => void;
}) {
  const time = useSendTime(later, scheduledAt, keep);
  return (
    <ConfirmActionModal
      id="campaign-send"
      isOpen
      isPending={isPending}
      confirmDisabled={time.isPast}
      onClose={onClose}
      onConfirm={() => onConfirm(time.sendAt)}
      icon={Send}
      title={later ? "Change the time" : `Send to ${peopleCount(count)} now?`}
      description={
        later ? `It goes to ${peopleCount(count)}.` : "It can’t be taken back."
      }
      cancelLabel="Cancel"
      confirmLabel={later ? "Save" : "Send now"}
      pendingLabel={later ? "Saving…" : "Sending…"}
    >
      {note ? <p className="m-0 text-[13px] text-(--muted)">{note}</p> : null}
      {later ? (
        <div>
          <FieldLabel htmlFor="send-dialog-at">Date and time</FieldLabel>
          <ThemedDateTimePicker
            id="send-dialog-at"
            ariaLabel="Date and time"
            value={time.value}
            onChange={time.setValue}
            triggerClassName={`${fieldClass} w-full`}
          />
          {time.isPast ? (
            <p role="alert" className="mt-1.5 mb-0 text-[12px] text-rose-500">
              Choose a time in the future.
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 text-[13px] text-rose-500">
          {error}
        </p>
      ) : null}
    </ConfirmActionModal>
  );
}
