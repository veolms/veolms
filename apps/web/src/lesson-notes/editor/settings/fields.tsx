import {
  NOTE_COLORS,
  NOTE_GAPS,
  type NoteCalloutIcon,
  type NoteColor,
  type NoteInline,
} from "@veolms/contracts";
import { columnWidths } from "@veolms/lesson-notes";
import { useEffect, useState, type ReactNode } from "react";
import { useInLessonEditorDepth } from "../../../components/lesson-editor/LessonEditorDepthContext";
import { SwatchRow } from "../../../components/lesson-editor/SwatchRow";
import { noteColorClass } from "../../blocks";
import { noteColorName } from "../NotesColorPicker";

/*
 * The controls the notes settings use: the card's layout panel and the
 * Edit lesson page's settings panel draw the same ones.
 */

export const FIELD_CLASS =
  "h-8 min-w-0 rounded-lg border border-(--border) bg-(--surface) px-2 text-sm text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)";
export const SMALL_BUTTON_CLASS =
  "h-8 rounded-lg px-2.5 text-xs font-semibold text-(--text-secondary) ring-1 ring-(--border) ring-inset transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) aria-pressed:bg-(--accent-soft) aria-pressed:text-(--accent-ink,var(--accent)) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-40";
export const TEXTAREA_CLASS =
  "min-h-20 min-w-0 rounded-lg border border-(--border) bg-(--surface) px-2 py-1.5 text-sm text-(--text) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)";

export const CODE_LANGUAGES = [
  "plain text",
  "javascript",
  "typescript",
  "json",
  "html",
  "css",
  "bash",
  "shell",
  "python",
  "java",
  "c",
  "c++",
  "go",
  "rust",
  "sql",
  "yaml",
  "markdown",
];

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs font-semibold text-(--muted)">
      {label}
      {children}
    </label>
  );
}

/** A setting that is on or off. */
export function CheckField({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm text-(--text)">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 accent-(--accent)"
      />
      {label}
    </label>
  );
}

/** A row of buttons of which one is chosen (alignment, a list's kind). */
export function ChoiceButtons<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-(--muted)">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([option, words]) => (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            onClick={() => onChange(option)}
            className={SMALL_BUTTON_CLASS}
          >
            {words}
          </button>
        ))}
      </div>
    </div>
  );
}

export function GapSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (gap: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs font-semibold text-(--muted)">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className={FIELD_CLASS}
      >
        {NOTE_GAPS.map((gap) => (
          <option key={gap} value={gap}>
            {gap} px
          </option>
        ))}
      </select>
    </label>
  );
}

export function ColorSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: NoteColor | null;
  onChange: (color: NoteColor | null) => void;
}) {
  const onPage = useInLessonEditorDepth();
  if (!onPage) {
    return (
      <label className="flex flex-col gap-1 text-xs font-semibold text-(--muted)">
        {label}
        <select
          value={value ?? "default"}
          onChange={(event) =>
            onChange(
              event.target.value === "default"
                ? null
                : (event.target.value as NoteColor),
            )
          }
          className={FIELD_CLASS}
        >
          {NOTE_COLORS.map((color) => (
            <option key={color} value={color}>
              {color === "default" ? "None" : noteColorName(color)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  // On the Edit lesson page: swatches. `lesson-note` gives them the
  // note's own colour values.
  return (
    <div className="lesson-note">
      <SwatchRow
        label={label}
        value={value === "default" ? null : value}
        onChange={onChange}
        options={COLOR_SWATCHES}
      />
    </div>
  );
}

/** Every block colour but "default" (that is "None"): text colours, then backgrounds. */
const COLOR_SWATCHES = NOTE_COLORS.filter((color) => color !== "default").map(
  (color) => ({
    value: color,
    name: noteColorName(color),
    fill: noteColorClass(color),
    mark: color.endsWith("_background") ? undefined : "A",
  }),
);

/**
 * A text field kept as typed and handed on only when it is left or Enter
 * is pressed: for values that are not valid while half typed (an address,
 * a link name). `onCommit` answers a problem to show, or null when taken.
 */
export function CommitField({
  label,
  value,
  placeholder,
  maxLength,
  onCommit,
}: {
  label: string;
  value: string;
  placeholder?: string;
  maxLength?: number;
  onCommit: (value: string) => string | null;
}) {
  const [typed, setTyped] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setTyped(value);
    setProblem(null);
  }, [value]);
  const commit = () => {
    if (typed === value) {
      setProblem(null);
      return;
    }
    setProblem(onCommit(typed));
  };
  return (
    <label className="flex flex-col gap-1 text-xs font-semibold text-(--muted)">
      {label}
      <input
        value={typed}
        placeholder={placeholder}
        maxLength={maxLength}
        aria-invalid={problem ? true : undefined}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          }
          if (event.key === "Escape") {
            setTyped(value);
            setProblem(null);
          }
        }}
        className={FIELD_CLASS}
      />
      {problem ? (
        <span
          role="alert"
          className="font-medium text-[color-mix(in_srgb,var(--danger)_70%,var(--text))]"
        >
          {problem}
        </span>
      ) : null}
    </label>
  );
}

/** Widths typed as percentages; they are stored as fractions summing to 1. */
export function ColumnWidthFields({
  widths,
  onChange,
}: {
  widths: number[];
  onChange: (widths: number[]) => void;
}) {
  const shown = widths.map((width) => Math.round(width * 1000) / 10);
  const [typed, setTyped] = useState(shown.map(String));
  const key = shown.join(",");
  useEffect(() => {
    setTyped(key.split(","));
  }, [key]);
  const apply = () => {
    const values = typed.map((value) => Number(value));
    if (values.some((value) => !Number.isFinite(value) || value <= 0)) {
      setTyped(shown.map(String));
      return;
    }
    onChange(columnWidths(values));
  };
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-xs font-semibold text-(--muted)">
        Column widths (%)
      </legend>
      <div className="flex flex-wrap gap-1.5">
        {typed.map((value, index) => (
          <input
            key={index}
            aria-label={`Column ${index + 1} width in percent`}
            inputMode="decimal"
            value={value}
            onChange={(event) =>
              setTyped((current) =>
                current.map((item, at) =>
                  at === index ? event.target.value : item,
                ),
              )
            }
            onBlur={apply}
            onKeyDown={(event) => {
              if (event.key === "Enter") apply();
            }}
            className={`${FIELD_CLASS} w-16`}
          />
        ))}
      </div>
      <p className="text-xs text-(--muted)">
        Shares are scaled to make 100%. You can also drag the line between
        columns.
      </p>
    </fieldset>
  );
}

export function IconField({
  icon,
  onChange,
}: {
  icon: NoteCalloutIcon;
  onChange: (icon: NoteCalloutIcon) => void;
}) {
  const [typed, setTyped] = useState(typeof icon === "string" ? icon : "");
  useEffect(() => {
    setTyped(typeof icon === "string" ? icon : "");
  }, [icon]);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-semibold text-(--muted)">Icon</span>
      <div className="flex gap-1.5">
        <input
          aria-label="Icon (an emoji)"
          value={typed}
          placeholder={icon && typeof icon === "object" ? "Picture" : "💡"}
          onChange={(event) => {
            const value = event.target.value;
            setTyped(value);
            const trimmed = value.trim();
            if (trimmed && Array.from(trimmed).length <= 8) onChange(trimmed);
          }}
          className={`${FIELD_CLASS} w-20 text-center`}
        />
        <button
          type="button"
          className={SMALL_BUTTON_CLASS}
          onClick={() => onChange(null)}
        >
          No icon
        </button>
      </div>
    </div>
  );
}

/**
 * A caption (of a picture or code block) as words. One with formatting
 * (from Notion) keeps its words when typed in here, not its formatting.
 */
export function CaptionField({
  caption,
  onChange,
}: {
  caption: NoteInline[] | null;
  onChange: (caption: NoteInline[] | null) => void;
}) {
  const formatted = Boolean(caption?.some((segment) => segment.marks?.length));
  return (
    <div className="flex flex-col gap-1">
      <Field label="Caption">
        <input
          value={caption?.map((segment) => segment.text).join("") ?? ""}
          maxLength={2000}
          onChange={(event) => {
            const text = event.target.value;
            onChange(text ? [{ type: "text", text }] : null);
          }}
          className={FIELD_CLASS}
        />
      </Field>
      {formatted ? (
        <p className="text-xs text-(--muted)">
          This caption has formatting. Typing here keeps the words and drops the
          formatting.
        </p>
      ) : null}
    </div>
  );
}
