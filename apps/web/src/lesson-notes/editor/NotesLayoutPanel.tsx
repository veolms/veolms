import { useEditorState, type Editor } from "@tiptap/react";
import type { NoteCalloutIcon, NoteColor } from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { equalWidths, widthsOf } from "./extensions/columns";
import {
  layoutTargets,
  setBlockAttrs,
  type LayoutTarget,
} from "./layoutTargets";
import {
  CODE_LANGUAGES,
  ColorSelect,
  ColumnWidthFields,
  Field,
  FIELD_CLASS,
  GapSelect,
  IconField,
  SMALL_BUTTON_CLASS,
} from "./settings/fields";

const BLOCK_NAMES: Record<string, string> = {
  [N.image]: "Picture",
  [N.embed]: "Embed",
  [N.columns]: "Columns",
  [N.callout]: "Callout",
  [N.codeBlock]: "Code",
  [N.table]: "Table",
  [N.toggle]: "Toggle",
};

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
