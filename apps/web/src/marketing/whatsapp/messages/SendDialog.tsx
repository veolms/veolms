import type { WhatsAppMarketingStatusResponse } from "@veolms/contracts";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { useState } from "react";

import { ConfirmActionModal } from "../../../shell/ConfirmActionModal";
import { ThemedDateTimePicker } from "../../../ThemedDateTimePicker";
import { formatCount } from "../whatsappHelpers";
import { FieldLabel } from "../../marketingUi";
import { toLocalValue } from "./VariableRows";

/** Days a send takes when Meta's daily room is smaller than the list. */
function daysToSend(
  count: number,
  status: WhatsAppMarketingStatusResponse,
): number | null {
  const { leftNow, dailyLimit, reservedForCodes } = status;
  if (leftNow === null || dailyLimit === null || count <= leftNow) return null;
  const perDay = dailyLimit - reservedForCodes;
  return perDay > 0 ? 1 + Math.ceil((count - leftNow) / perDay) : null;
}

function tomorrowAtTen(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(10, 0, 0, 0);
  return toLocalValue(date.toISOString());
}

export function SendDialog({
  later,
  count,
  status,
  isPending,
  error,
  onClose,
  onConfirm,
}: {
  later: boolean;
  count: number;
  status: WhatsAppMarketingStatusResponse | undefined;
  isPending: boolean;
  error: string;
  onClose: () => void;
  /** The time chosen, or null for now. */
  onConfirm: (sendAt: string | null) => void;
}) {
  const [sendAt, setSendAt] = useState(tomorrowAtTen);
  const days = status ? daysToSend(count, status) : null;
  const inFuture = new Date(sendAt).getTime() > Date.now();
  return (
    <ConfirmActionModal
      id="whatsapp-send"
      isOpen
      isPending={isPending}
      confirmDisabled={later && !inFuture}
      onClose={onClose}
      onConfirm={() => onConfirm(later ? new Date(sendAt).toISOString() : null)}
      icon={Send}
      title={later ? "Schedule this campaign?" : "Send this campaign now?"}
      description={`It goes to ${formatCount(count)} ${count === 1 ? "person" : "people"}. Meta charges for each delivered message.`}
      cancelLabel="Cancel"
      confirmLabel={later ? "Schedule" : "Send now"}
      pendingLabel={later ? "Scheduling…" : "Sending…"}
    >
      {days ? (
        <p className="m-0 text-[13px] text-(--text)">
          This will take about {days} days, so sign-in codes keep working.
        </p>
      ) : null}
      {later ? (
        <div>
          <FieldLabel htmlFor="whatsapp-send-at">Date and time</FieldLabel>
          <ThemedDateTimePicker
            id="whatsapp-send-at"
            ariaLabel="Date and time"
            value={sendAt}
            onChange={setSendAt}
          />
          {inFuture ? null : (
            <p role="alert" className="mt-1.5 mb-0 text-[12px] text-rose-500">
              Choose a time in the future.
            </p>
          )}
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
