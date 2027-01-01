import type { NoteColor } from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { setBlockAttrs } from "../layoutTargets";
import { setListKind } from "./commands";
import { CheckField, ChoiceButtons, ColorSelect } from "./fields";
import {
  SettingsGroup,
  useSettingsNotice,
  type BlockSettingsProps,
} from "./SettingsGroup";

const LIST_KINDS = [
  [N.bulletList, "Bullets"],
  [N.orderedList, "Numbers"],
  [N.taskList, "To-dos"],
] as const;

/**
 * A list's kind: bullets, numbers or to-dos. In a list inside a list, each
 * group changes its own list only (the one at `target.pos`).
 */
export function ListSettings({ editor, target }: BlockSettingsProps) {
  const say = useSettingsNotice();
  const kind = target.node.type.name;
  const turnInto = (next: string) => {
    if (next === kind) return;
    const problem = setListKind(editor, target.pos, next);
    if (problem) say(problem);
  };
  return (
    <SettingsGroup title="List">
      <ChoiceButtons
        label="Kind"
        value={kind}
        options={LIST_KINDS}
        onChange={turnInto}
      />
    </SettingsGroup>
  );
}

/** One list item: its colour and, on a to-do list, whether it is done. */
export function ListItemSettings({ editor, target }: BlockSettingsProps) {
  const { attrs } = target.node;
  return (
    <SettingsGroup title="List item">
      <ColorSelect
        label="Colour"
        value={(attrs.color as NoteColor | null) ?? null}
        onChange={(color) => setBlockAttrs(editor, target.pos, { color })}
      />
      {target.node.type.name === N.taskItem ? (
        <CheckField
          label="Done"
          checked={attrs.checked === true}
          onChange={(checked) => setBlockAttrs(editor, target.pos, { checked })}
        />
      ) : null}
    </SettingsGroup>
  );
}
