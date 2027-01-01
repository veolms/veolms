import { useId } from "react";

import { taskFieldClasses } from "../tasks/taskPageStyles";
import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { fieldLabelClasses } from "./LivePanelParts";
import {
  browserTimeZone,
  dateFieldColours,
  instantToWallValue,
} from "./workshopHelpers";

/** A day and when it starts: two fields for one value, "2026-12-24T19:36". */
export function DayAndStart({
  value,
  onChange,
  of = "",
  timeZone = browserTimeZone(),
  disabled = false,
}: {
  value: string;
  /** Without its day or its time while one of them is still empty. */
  onChange: (value: string) => void;
  /** " of day 2", for a screen reader. */
  of?: string;
  /** Where the day is meant: the earliest one is today there. */
  timeZone?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const [day = "", time = ""] = value.split("T");
  const change = (nextDay: string, nextTime: string) =>
    onChange(nextDay || nextTime ? `${nextDay}T${nextTime}` : "");
  return (
    <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-2.5 max-[359px]:grid-cols-1">
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-day`} className={fieldLabelClasses}>
          Day
        </label>
        <ThemedDateTimePicker
          dateOnly
          id={`${id}-day`}
          value={day}
          min={instantToWallValue(new Date().toISOString(), timeZone).slice(
            0,
            10,
          )}
          onChange={(next) => change(next, time)}
          disabled={disabled}
          ariaLabel={`Day${of}`}
          placeholder="Pick a day"
          className="w-full"
          triggerClassName={`${dateFieldColours} h-11 rounded-xl! text-sm!`}
        />
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={`${id}-start`} className={fieldLabelClasses}>
          Starts
        </label>
        <input
          type="time"
          id={`${id}-start`}
          value={time}
          onChange={(event) => change(day, event.target.value)}
          disabled={disabled}
          aria-label={`Starts${of}`}
          className={taskFieldClasses}
        />
      </div>
    </div>
  );
}
