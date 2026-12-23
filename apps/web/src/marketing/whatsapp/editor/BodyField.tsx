import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { SmileyIcon as Smiley } from "@phosphor-icons/react/Smiley";
import { TextBIcon as Bold } from "@phosphor-icons/react/TextB";
import { TextItalicIcon as Italic } from "@phosphor-icons/react/TextItalic";
import { TextStrikethroughIcon as Strike } from "@phosphor-icons/react/TextStrikethrough";
import type { WhatsAppParameterFormat } from "@veolms/contracts";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { CHAT_THEME } from "../../../chat/chatTheme";
import { EmojiPanel } from "../../../chat/EmojiPanel";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../../components/ui/popover";
import { cn } from "../../../lib/utils";
import { inputClass } from "../../../workshops/workshopHelpers";
import { FieldLabel } from "../whatsappUi";
import { Field } from "./problems";
import { insertVariable } from "./templateDraft";

const MARKS = [
  ["Bold", "*", Bold],
  ["Italic", "_", Italic],
  ["Strikethrough", "~", Strike],
  ["Monospace", "```", Code],
] as const;

const toolClass =
  "inline-flex size-10 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) sm:size-9";

/** The message box with WhatsApp's formatting tools and variables. */
export function BodyField({
  id,
  name,
  label,
  value,
  max,
  format,
  rows = 6,
  onChange,
}: {
  id: string;
  /** The problems' path: "body" or "cards.1.body". */
  name: string;
  label: string;
  value: string;
  max: number;
  format: WhatsAppParameterFormat;
  rows?: number;
  onChange: (value: string) => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [emoji, setEmoji] = useState(false);

  /** Changes the text and puts the selection back where it belongs. */
  function apply(next: string, start: number, end: number) {
    // At once, so the next key typed lands after what was added.
    flushSync(() => onChange(next));
    select(start, end);
  }
  function select(start: number, end: number) {
    box.current?.focus();
    box.current?.setSelectionRange(start, end);
  }
  const selection = () => [
    box.current?.selectionStart ?? value.length,
    box.current?.selectionEnd ?? value.length,
  ];

  function wrap(mark: string) {
    const [start, end] = selection() as [number, number];
    apply(
      `${value.slice(0, start)}${mark}${value.slice(start, end)}${mark}${value.slice(end)}`,
      start + mark.length,
      end + mark.length,
    );
  }

  return (
    <Field name={name}>
      {(field) => (
        <>
          <FieldLabel htmlFor={id} hint={`${value.length}/${max}`}>
            {label}
          </FieldLabel>
          <textarea
            ref={box}
            id={id}
            rows={rows}
            value={value}
            maxLength={max}
            aria-invalid={field.invalid}
            aria-describedby={field.describedBy}
            onChange={(event) => onChange(event.target.value)}
            placeholder="Write your message"
            className={`${inputClass} block h-auto w-full resize-y rounded-xl py-2.5 leading-6 sm:h-auto`}
          />
          <div
            role="toolbar"
            aria-label="Formatting"
            className="mt-1 flex flex-wrap items-center justify-end gap-0.5"
          >
            <Popover open={emoji} onOpenChange={setEmoji}>
              <PopoverTrigger
                type="button"
                aria-label="Insert emoji"
                title="Insert emoji"
                className={toolClass}
              >
                <Smiley size={18} aria-hidden="true" />
              </PopoverTrigger>
              {emoji ? (
                <PopoverContent
                  align="end"
                  side="top"
                  className={cn(
                    CHAT_THEME,
                    "w-[min(20rem,calc(100vw-1.5rem))] overflow-hidden p-0",
                  )}
                >
                  <EmojiPanel
                    height="min(20rem, calc(var(--available-height, 20rem) - 2px))"
                    onPick={(picked) => {
                      const [start, end] = selection() as [number, number];
                      const after = start + picked.length;
                      setEmoji(false);
                      apply(
                        `${value.slice(0, start)}${picked}${value.slice(end)}`,
                        after,
                        after,
                      );
                      // The closing panel gives focus back to its button.
                      requestAnimationFrame(() => select(after, after));
                    }}
                  />
                </PopoverContent>
              ) : null}
            </Popover>
            {MARKS.map(([title, mark, Icon]) => (
              <button
                key={title}
                type="button"
                aria-label={title}
                title={title}
                onClick={() => wrap(mark)}
                className={toolClass}
              >
                <Icon size={18} aria-hidden="true" />
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                const [start, end] = selection() as [number, number];
                const next = insertVariable(value, start, end, format);
                apply(next.value, ...next.selection);
              }}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-lg border-none bg-transparent px-2.5 text-[13px] font-semibold text-(--accent) hover:bg-(--accent)/10 focus-visible:outline-2 focus-visible:outline-(--accent) sm:min-h-9"
            >
              <Plus size={14} weight="bold" aria-hidden="true" />
              Add variable
            </button>
          </div>
        </>
      )}
    </Field>
  );
}
