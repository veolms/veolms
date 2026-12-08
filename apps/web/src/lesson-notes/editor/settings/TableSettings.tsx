import { setBlockAttrs } from "../layoutTargets";
import { CheckField, SMALL_BUTTON_CLASS } from "./fields";
import {
  SettingsGroup,
  SettingsHint,
  type BlockSettingsProps,
} from "./SettingsGroup";

/** A table's header row and column, and its rows and columns. */
export function TableSettings({ editor, target }: BlockSettingsProps) {
  const { attrs } = target.node;
  const set = (next: Record<string, unknown>) =>
    setBlockAttrs(editor, target.pos, next);
  const rows = target.node.childCount;
  const columns = target.node.firstChild?.childCount ?? 0;
  // Rows and columns are added and removed where the cursor is in the table.
  const inTable = editor.state.selection.from > target.pos;
  const actions = [
    ["Add row", () => editor.chain().focus().addRowAfter().run(), true],
    ["Remove row", () => editor.chain().focus().deleteRow().run(), rows > 1],
    ["Add column", () => editor.chain().focus().addColumnAfter().run(), true],
    [
      "Remove column",
      () => editor.chain().focus().deleteColumn().run(),
      columns > 1,
    ],
    ["Delete table", () => editor.chain().focus().deleteTable().run(), true],
  ] as const;
  return (
    <SettingsGroup title="Table">
      <SettingsHint>
        {rows} {rows === 1 ? "row" : "rows"}, {columns}{" "}
        {columns === 1 ? "column" : "columns"}
      </SettingsHint>
      <div className="flex flex-wrap gap-1.5">
        {actions.map(([label, run, allowed]) => (
          <button
            key={label}
            type="button"
            disabled={!inTable || !allowed}
            onMouseDown={(event) => event.preventDefault()}
            onClick={run}
            className={SMALL_BUTTON_CLASS}
          >
            {label}
          </button>
        ))}
      </div>
      {inTable ? null : (
        <SettingsHint>
          Click in a cell to add or remove rows there.
        </SettingsHint>
      )}
      <CheckField
        label="First row is a header"
        checked={attrs.headerRow === true}
        onChange={(headerRow) => set({ headerRow })}
      />
      <CheckField
        label="First column is a header"
        checked={attrs.headerColumn === true}
        onChange={(headerColumn) => set({ headerColumn })}
      />
    </SettingsGroup>
  );
}
