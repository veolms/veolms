import { useState } from "react";

import { FilterChips } from "../components/FilterChips";
import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { dayFromToday } from "./taskCatalog";
import { taskLabelClasses } from "./taskStyles";

type Due = "none" | "today" | "tomorrow" | "date";
const DUE_CHIPS: ReadonlyArray<{ id: Due; label: string }> = [
  { id: "none", label: "None" },
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "date", label: "Pick a date" },
];

/**
 * A task's due day as the New task form asks for it: None, Today, Tomorrow
 * or a picked date. `value` is `yyyy-mm-dd`, or null for no date.
 */
export function DueField({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (day: string | null) => void;
}) {
  // "Pick a date" stays chosen while its day is today or tomorrow.
  const [picking, setPicking] = useState(false);
  const due: Due = picking
    ? "date"
    : !value
      ? "none"
      : value === dayFromToday()
        ? "today"
        : value === dayFromToday(1)
          ? "tomorrow"
          : "date";
  return (
    <div className="flex flex-col gap-1.5">
      <span className={taskLabelClasses}>Due</span>
      <FilterChips
        ariaLabel="Due day"
        items={DUE_CHIPS}
        value={due}
        onChange={(next) => {
          setPicking(next === "date");
          onChange(
            next === "none"
              ? null
              : next === "today"
                ? dayFromToday()
                : next === "tomorrow"
                  ? dayFromToday(1)
                  : (value ?? dayFromToday(1)),
          );
        }}
        wrap
      />
      {due === "date" ? (
        <ThemedDateTimePicker
          dateOnly
          ariaLabel="Due date"
          value={value ?? ""}
          min={dayFromToday()}
          onChange={(day) => onChange(day || null)}
        />
      ) : null}
    </div>
  );
}
