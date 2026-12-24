import { useState } from "react";

import { useDeviceDraft, type AutosyncKey } from "../../lib/autosync";
import type { MarketingChannel } from "../marketingHelpers";

/** A date as the date picker writes it, in the reader's own time zone. */
export function toLocalValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function tomorrowAtTen(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(10, 0, 0, 0);
  return toLocalValue(date);
}

/** Where a campaign's chosen time is kept until it is sent or scheduled. */
export const sendTimeKey = (
  channel: MarketingChannel,
  campaignId: string,
  /** A first schedule, or a new time for one already scheduled. */
  scope: "send" | "reschedule",
): AutosyncKey => ({
  entity: `send-time-${channel}`,
  entityId: campaignId,
  scope,
});

interface Chosen {
  later: boolean;
  /** Empty: none chosen, so tomorrow at ten. */
  value: string;
  /** The scheduled time it was changed from, or empty. */
  from: string;
}

/** Now, or a chosen date and time; kept on the device when `keep` is given. */
export function useSendTime(
  startLater = false,
  startAt?: string | null,
  keep?: AutosyncKey,
) {
  const initial: Chosen = {
    later: startLater,
    value: startAt ? toLocalValue(new Date(startAt)) : "",
    from: startAt ?? "",
  };
  const chosen = useDeviceDraft<Chosen>({
    key: keep ?? { entity: "send-time", entityId: "once", scope: "send" },
    initialValue: initial,
    enabled: Boolean(keep),
    // A time the campaign was since moved from never comes back.
    accept: (kept) =>
      typeof kept?.later === "boolean" &&
      typeof kept.value === "string" &&
      kept.from === initial.from,
  });
  const [fallback] = useState(tomorrowAtTen);
  const { later } = chosen.value;
  const value = chosen.value.value || fallback;
  const at = new Date(value);
  const isPast = later && !(at.getTime() > Date.now());
  return {
    later,
    setLater: (next: boolean) =>
      chosen.setValue((current) => ({ ...current, later: next })),
    value,
    setValue: (next: string) =>
      chosen.setValue((current) => ({ ...current, value: next })),
    /** Once it is sent or scheduled. */
    forget: chosen.forget,
    isPast,
    /** Null: now. */
    sendAt: later && !isPast ? at.toISOString() : null,
  };
}
export type SendTime = ReturnType<typeof useSendTime>;
