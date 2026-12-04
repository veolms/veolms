import { equalWidths, widthsOf } from "../extensions/columns";
import { setBlockAttrs } from "../layoutTargets";
import { addColumn, removeLastColumn } from "./commands";
import {
  ColumnWidthFields,
  FIELD_CLASS,
  GapSelect,
  SMALL_BUTTON_CLASS,
} from "./fields";
import {
  SettingsGroup,
  SettingsHint,
  type BlockSettingsProps,
} from "./SettingsGroup";

const MIN_COLUMNS = 2;
const MAX_COLUMNS = 5;

/** How many columns, their widths, the gap, and how they stack on phones. */
export function ColumnsSettings({ editor, target }: BlockSettingsProps) {
  const { attrs, childCount } = target.node;
  const set = (next: Record<string, unknown>) =>
    setBlockAttrs(editor, target.pos, next);
  const widths = widthsOf(attrs.widths, childCount);
  return (
    <SettingsGroup title="Columns">
      <div
        role="group"
        aria-label="Number of columns"
        className="flex flex-col gap-1"
      >
        <span className="text-xs font-semibold text-(--muted)">
          {childCount} columns
        </span>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={childCount >= MAX_COLUMNS}
            onClick={() => addColumn(editor, target.pos)}
            className={SMALL_BUTTON_CLASS}
          >
            Add column
          </button>
          <button
            type="button"
            disabled={childCount <= MIN_COLUMNS}
            onClick={() => removeLastColumn(editor, target.pos)}
            className={SMALL_BUTTON_CLASS}
          >
            Remove last column
          </button>
        </div>
        <SettingsHint>
          What the last column holds moves into the one before it.
        </SettingsHint>
      </div>
      <ColumnWidthFields
        key={childCount}
        widths={widths}
        onChange={(next) => set({ widths: next })}
      />
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className={SMALL_BUTTON_CLASS}
          onClick={() => set({ widths: equalWidths(childCount) })}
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
    </SettingsGroup>
  );
}
