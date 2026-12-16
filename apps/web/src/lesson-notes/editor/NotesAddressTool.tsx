import { useId, useState, type ReactNode } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
import { notesToolClass, useNotesToolPopoverSide } from "./NotesToolButton";

/**
 * A toolbar tool that asks for a web address (a link, an embed) in a small
 * popover. `onApply` answers a message when the address cannot be used.
 */
export function NotesAddressTool({
  label,
  icon,
  active = false,
  initialValue = "",
  placeholder,
  applyLabel,
  onApply,
  onRemove,
}: {
  label: string;
  icon: ReactNode;
  active?: boolean;
  initialValue?: string;
  placeholder: string;
  applyLabel: string;
  onApply: (address: string) => string | null;
  onRemove?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const side = useNotesToolPopoverSide();
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const inputId = useId();
  const problemId = useId();

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setValue(initialValue);
          setProblem(null);
        }
      }}
    >
      <PopoverTrigger
        type="button"
        title={label}
        aria-label={label}
        onMouseDown={(event) => event.preventDefault()}
        className={notesToolClass(active || open)}
      >
        {icon}
      </PopoverTrigger>
      {open ? (
        <PopoverContent align="start" side={side} className="w-80 p-3">
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const message = onApply(value.trim());
              if (message) {
                setProblem(message);
                return;
              }
              setOpen(false);
            }}
          >
            <label
              htmlFor={inputId}
              className="text-xs font-semibold text-(--muted)"
            >
              {label}
            </label>
            <input
              id={inputId}
              autoFocus
              value={value}
              placeholder={placeholder}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? problemId : undefined}
              onChange={(event) => setValue(event.target.value)}
              className="h-9 rounded-lg border border-(--border) bg-(--surface) px-2.5 text-sm text-(--text) outline-none focus-visible:border-(--accent)"
            />
            {problem ? (
              <p
                id={problemId}
                role="alert"
                className="text-xs font-medium text-[color-mix(in_srgb,#e11d48_70%,var(--text))]"
              >
                {problem}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              {onRemove && initialValue ? (
                <button
                  type="button"
                  onClick={() => {
                    onRemove();
                    setOpen(false);
                  }}
                  className="h-8 rounded-lg px-3 text-xs font-semibold text-(--text-secondary) hover:bg-(--hover)"
                >
                  Remove
                </button>
              ) : null}
              <button
                type="submit"
                className="h-8 rounded-lg bg-(--accent) px-3 text-xs font-semibold text-(--on-accent) hover:bg-(--accent-hover)"
              >
                {applyLabel}
              </button>
            </div>
          </form>
        </PopoverContent>
      ) : null}
    </Popover>
  );
}
