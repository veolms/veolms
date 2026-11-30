import { useEditorState, type Editor } from "@tiptap/react";
import {
  NOTE_COLORS,
  NOTE_GAPS,
  type NoteCalloutIcon,
  type NoteColor,
} from "@veolms/contracts";
import { columnWidths, TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { useEffect, useState, type ReactNode } from "react";
import { equalWidths, widthsOf } from "./extensions/columns";
import {
  layoutTargets,
  setBlockAttrs,
  type LayoutTarget,
} from "./layoutTargets";
import { noteColorName } from "./NotesColorPicker";

const FIELD_CLASS =
  "h-8 min-w-0 rounded-lg border border-(--border) bg-(--surface) px-2 text-sm text-(--text) outline-none focus-visible:border-(--accent)";
const SMALL_BUTTON_CLASS =
  "h-8 rounded-lg px-2.5 text-xs font-semibold text-(--text-secondary) ring-1 ring-(--border) ring-inset transition-colors hover:bg-(--hover) hover:text-(--text) aria-pressed:bg-(--accent-soft) aria-pressed:text-(--accent-ink,var(--accent))";

const BLOCK_NAMES: Record<string, string> = {
  [N.image]: "Picture",
  [N.embed]: "Embed",
  [N.columns]: "Columns",
  [N.callout]: "Callout",
  [N.codeBlock]: "Code",
  [N.table]: "Table",
  [N.toggle]: "Toggle",
};

const CODE_LANGUAGES = [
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

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-semibold text-(--muted)">
      {label}
      {children}
    </label>
  );
}

function GapSelect({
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

function ColorSelect({
  label,
  value,
  onChange,
}: {
  label: string;
  value: NoteColor | null;
  onChange: (color: NoteColor | null) => void;
}) {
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

/** Widths typed as percentages; they are stored as fractions summing to 1. */
function ColumnWidthFields({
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

function IconField({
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

function TargetSection({
  editor,
  target,
}: {
  editor: Editor;
  target: LayoutTarget;
}) {
  const set = (attrs: Record<string, unknown>) =>
    setBlockAttrs(editor, target.pos, attrs);
  const { attrs } = target;

  switch (target.type) {
    case N.image: {
      const width = Number(attrs.width) || 1;
      return (
        <>
          <label className="flex flex-col gap-1 text-xs font-semibold text-(--muted)">
            Width: {Math.round(width * 100)}%
            <input
              type="range"
              min={10}
              max={100}
              step={5}
              value={Math.round(width * 100)}
              onChange={(event) =>
                set({ width: Number(event.target.value) / 100 })
              }
              className="accent-(--accent)"
            />
          </label>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-(--muted)">Align</span>
            <div className="flex gap-1.5">
              {(["left", "center", "right"] as const).map((align) => (
                <button
                  key={align}
                  type="button"
                  aria-pressed={attrs.align === align}
                  onClick={() => set({ align })}
                  className={SMALL_BUTTON_CLASS}
                >
                  {align[0]!.toUpperCase() + align.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <Field label="Description for screen readers">
            <input
              value={(attrs.alt as string) ?? ""}
              maxLength={500}
              onChange={(event) => set({ alt: event.target.value })}
              className={FIELD_CLASS}
            />
          </Field>
        </>
      );
    }
    case N.columns: {
      const widths = widthsOf(attrs.widths, target.childCount);
      return (
        <>
          <ColumnWidthFields
            widths={widths}
            onChange={(next) => set({ widths: next })}
          />
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className={SMALL_BUTTON_CLASS}
              onClick={() => set({ widths: equalWidths(target.childCount) })}
            >
              Equal widths
            </button>
          </div>
          <GapSelect
            label="Gap between columns"
            value={Number(attrs.gap) || 0}
            onChange={(gap) => set({ gap })}
          />
          <label className="flex flex-col gap-1 text-xs font-semibold text-(--muted)">
            On phones, stack
            <select
              value={attrs.stackOrder === "reverse" ? "reverse" : "normal"}
              onChange={(event) => set({ stackOrder: event.target.value })}
              className={FIELD_CLASS}
            >
              <option value="normal">First column on top</option>
              <option value="reverse">Last column on top</option>
            </select>
          </label>
        </>
      );
    }
    case N.callout:
      return (
        <>
          <IconField
            icon={attrs.icon as NoteCalloutIcon}
            onChange={(icon) => set({ icon })}
          />
          <ColorSelect
            label="Colour"
            value={(attrs.color as NoteColor | null) ?? "gray_background"}
            onChange={(color) => set({ color: color ?? "default" })}
          />
          <GapSelect
            label="Gap after the icon"
            value={Number(attrs.gap) || 0}
            onChange={(gap) => set({ gap })}
          />
        </>
      );
    case N.codeBlock:
      return (
        <>
          <label className="flex flex-col gap-1 text-xs font-semibold text-(--muted)">
            Language
            <input
              list="notes-code-languages"
              value={(attrs.language as string | null) ?? ""}
              maxLength={40}
              onChange={(event) =>
                set({ language: event.target.value.toLowerCase() })
              }
              className={FIELD_CLASS}
            />
            <datalist id="notes-code-languages">
              {CODE_LANGUAGES.map((language) => (
                <option key={language} value={language} />
              ))}
            </datalist>
          </label>
          <label className="flex items-center gap-2 text-sm text-(--text)">
            <input
              type="checkbox"
              checked={attrs.wrap === true}
              onChange={(event) => set({ wrap: event.target.checked })}
              className="size-4 accent-(--accent)"
            />
            Wrap long lines
          </label>
        </>
      );
    case N.table:
      return (
        <>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["Add row", () => editor.chain().focus().addRowAfter().run()],
                ["Remove row", () => editor.chain().focus().deleteRow().run()],
                [
                  "Add column",
                  () => editor.chain().focus().addColumnAfter().run(),
                ],
                [
                  "Remove column",
                  () => editor.chain().focus().deleteColumn().run(),
                ],
                [
                  "Delete table",
                  () => editor.chain().focus().deleteTable().run(),
                ],
              ] as const
            ).map(([label, run]) => (
              <button
                key={label}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={run}
                className={SMALL_BUTTON_CLASS}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-(--text)">
            <input
              type="checkbox"
              checked={attrs.headerRow === true}
              onChange={(event) => set({ headerRow: event.target.checked })}
              className="size-4 accent-(--accent)"
            />
            First row is a header
          </label>
          <label className="flex items-center gap-2 text-sm text-(--text)">
            <input
              type="checkbox"
              checked={attrs.headerColumn === true}
              onChange={(event) => set({ headerColumn: event.target.checked })}
              className="size-4 accent-(--accent)"
            />
            First column is a header
          </label>
        </>
      );
    case N.toggle:
      return (
        <label className="flex items-center gap-2 text-sm text-(--text)">
          <input
            type="checkbox"
            checked={attrs.open === true}
            onChange={(event) => set({ open: event.target.checked })}
            className="size-4 accent-(--accent)"
          />
          Learners see it open at first
        </label>
      );
    case N.embed:
      return (
        <p className="text-xs break-all text-(--muted)">
          {attrs.url as string}
        </p>
      );
    default:
      return null;
  }
}

/**
 * Settings of the block the cursor is in: picture width and alignment,
 * column widths, gaps and stacking, callout icon and colour, code language,
 * table rows and columns, a toggle's first state, and a block's colour.
 */
export function NotesLayoutPanel({ editor }: { editor: Editor }) {
  const { layout, colored } = useEditorState({
    editor,
    selector: ({ editor: current }) => layoutTargets(current.state),
  });

  if (!layout.length && !colored) {
    return (
      <p className="text-sm text-(--muted)">
        Put the cursor in a block, or click a picture, to set its layout here.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {layout.map((target) => (
        <section
          key={`${target.type}-${target.pos}`}
          aria-label={BLOCK_NAMES[target.type]}
          className="flex flex-col gap-2.5"
        >
          <h3 className="text-sm font-semibold text-(--text)">
            {BLOCK_NAMES[target.type]}
          </h3>
          <TargetSection editor={editor} target={target} />
        </section>
      ))}
      {colored ? (
        <section aria-label="Block colour" className="flex flex-col gap-2.5">
          <ColorSelect
            label="Block colour"
            value={(colored.attrs.color as NoteColor | null) ?? null}
            onChange={(color) => setBlockAttrs(editor, colored.pos, { color })}
          />
        </section>
      ) : null}
    </div>
  );
}
