import { useState } from "react";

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

/** Now, or a chosen date and time. */
export function useSendTime(startLater = false, startAt?: string | null) {
  const [later, setLater] = useState(startLater);
  const [value, setValue] = useState(() =>
    startAt ? toLocalValue(new Date(startAt)) : tomorrowAtTen(),
  );
  const at = new Date(value);
  const isPast = later && !(at.getTime() > Date.now());
  return {
    later,
    setLater,
    value,
    setValue,
    isPast,
    /** Null: now. */
    sendAt: later && !isPast ? at.toISOString() : null,
  };
}
export type SendTime = ReturnType<typeof useSendTime>;
