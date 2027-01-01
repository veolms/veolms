import { useId, useRef, useState, type KeyboardEvent } from "react";
import { XIcon } from "@phosphor-icons/react/X";
import "./lesson-editor.css";

const splitTopics = (text: string) =>
  text
    .split(",")
    .map((topic) => topic.trim())
    .filter(Boolean);

/**
 * Short words as chips over a comma-separated string (a lab's topics):
 * Enter or a comma adds what is typed, Backspace in the empty field takes
 * the last chip off, and each chip has its own remove button. At most
 * `max` chips of `maxLength` characters each; a repeat is not added again.
 * What is typed is also added when the field loses focus. When `validate`
 * returns a message, the topic is kept in the input and the message shows.
 */
export function TopicChips({
  label,
  value,
  onChange,
  max,
  maxLength,
  validate,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max: number;
  maxLength: number;
  validate?: (topic: string) => string | null;
}) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const countId = useId();
  const chips = splitTopics(value);
  const full = chips.length >= max;

  const add = (text: string): boolean => {
    const next = [...chips];
    for (const topic of splitTopics(text)) {
      const word = topic.slice(0, maxLength);
      const problem = validate?.(word) ?? null;
      if (problem) {
        setError(problem);
        return false;
      }
      if (next.length >= max) break;
      if (!next.includes(word)) next.push(word);
    }
    setError(null);
    if (next.length !== chips.length) onChange(next.join(", "));
    return true;
  };

  const remove = (at: number) => {
    setError(null);
    onChange(chips.filter((_, index) => index !== at).join(", "));
    inputRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      if (add(draft)) setDraft("");
    } else if (event.key === "Backspace" && draft === "" && chips.length) {
      event.preventDefault();
      remove(chips.length - 1);
    }
  };

  return (
    <div className="grid w-full gap-1">
      <div className="le-field flex min-h-9.5 w-full flex-wrap items-center gap-1.5 rounded-[10px] px-2 py-1.5">
        {chips.map((topic, at) => (
          <span
            key={`${at}-${topic}`}
            className="inline-flex h-6.5 max-w-full items-center gap-1 rounded-[7px] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] pr-0.5 pl-2 text-xs font-semibold text-(--text)"
          >
            <span className="truncate">{topic}</span>
            <button
              type="button"
              aria-label={`Remove ${topic}`}
              title="Remove"
              onClick={() => remove(at)}
              className="inline-grid h-5.5 w-5.5 shrink-0 cursor-pointer place-items-center rounded-[5px] text-(--le-text-2) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)"
            >
              <XIcon size={11} weight="bold" aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={draft}
          aria-label={label}
          aria-describedby={countId}
          aria-invalid={error ? true : undefined}
          readOnly={full}
          placeholder={full ? `${max} of ${max} added` : "Add a topic…"}
          onChange={(event) => {
            const text = event.target.value;
            if (text.includes(",")) {
              if (add(text)) setDraft("");
              else setDraft(text.replaceAll(",", ""));
            } else {
              if (error) setError(null);
              setDraft(text.slice(0, maxLength));
            }
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (!draft.trim()) {
              setDraft("");
              setError(null);
              return;
            }
            if (add(draft)) setDraft("");
          }}
          className="h-6.5 min-w-28 flex-1 bg-transparent px-1 text-base! text-(--text) outline-none placeholder:text-(--le-text-4) sm:text-[calc(0.8125rem*var(--le-scale,1))]!"
        />
        <span id={countId} className="sr-only">
          {chips.length} of {max} topics. Press Enter or a comma to add one.
        </span>
      </div>
      {error ? (
        <p role="alert" className="m-0 text-xs text-(--danger)">
          {error}
        </p>
      ) : null}
    </div>
  );
}
