import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { useRef, useState } from "react";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
import { cn } from "../../lib/utils";
import { CHAT_THEME } from "../chatTheme";
import { RAISED, TIME_BLUE } from "./scheduleStyles";
import { SCHEDULE_TITLE, ScheduleWindow } from "./ScheduleWindow";
import { firstChoice, whenText } from "./scheduleTime";

/** "Tomorrow, 9:00 AM": pressed, the window to change it opens beside it. */
export function ScheduledTimeButton({
  at,
  open,
  onOpenChange,
  onSave,
  boxed = false,
  unseen = false,
}: {
  at: Date;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (at: Date) => void;
  /** In the edit view: the full width, with a border. */
  boxed?: boolean;
  /** Only the place where the window opens; something else stands there. */
  unseen?: boolean;
}) {
  return (
    // In the edit view a press outside only closes it: the same press on the
    // back arrow would leave with the time that was just picked.
    <Popover open={open} onOpenChange={onOpenChange} modal={boxed}>
      <PopoverTrigger
        aria-label={`Change the time: ${whenText(at)}`}
        aria-hidden={unseen || undefined}
        tabIndex={unseen ? -1 : undefined}
        className={cn(
          "relative inline-flex cursor-pointer items-center gap-2 border-0 text-[0.875rem]! font-medium! text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) aria-expanded:bg-(--hover)",
          boxed
            ? "mt-1.75 h-11 w-full rounded-xl border border-solid border-(--chat-line-strong) bg-(--chat-bg) px-3.5"
            : "mt-0.5 -ml-2.5 h-10 justify-self-start rounded-[10px] bg-transparent px-2.5",
        )}
      >
        <Clock
          size={17}
          weight="regular"
          className={TIME_BLUE}
          aria-hidden="true"
        />
        <span>{whenText(at)}</span>
        <CaretDown
          size={12}
          weight="regular"
          className={cn("text-(--muted)", boxed && "ml-auto")}
          aria-hidden="true"
        />
      </PopoverTrigger>
      {open ? (
        <TimeWindow
          at={at}
          onClose={() => onOpenChange(false)}
          onSave={(next) => {
            onOpenChange(false);
            onSave(next);
          }}
        />
      ) : null}
    </Popover>
  );
}

function TimeWindow({
  at,
  onSave,
  onClose,
}: {
  at: Date;
  onSave: (at: Date) => void;
  onClose: () => void;
}) {
  const saveRef = useRef<HTMLButtonElement>(null);
  const [value, setValue] = useState(() =>
    +at > Date.now() ? at : firstChoice(),
  );
  return (
    <PopoverContent
      align="start"
      sideOffset={6}
      collisionPadding={12}
      initialFocus={saveRef}
      aria-label={SCHEDULE_TITLE}
      className={cn(
        CHAT_THEME,
        RAISED,
        "w-84 max-w-[calc(100vw-24px)] max-[640px]:w-[calc(100vw-24px)] overflow-x-hidden overflow-y-auto rounded-[14px] shadow-[0_18px_48px_rgb(0_0_0/0.35)] backdrop-blur-none",
      )}
    >
      <ScheduleWindow
        value={value}
        onChange={setValue}
        saveLabel="Save"
        saveRef={saveRef}
        onSave={onSave}
        onClose={onClose}
      />
    </PopoverContent>
  );
}
