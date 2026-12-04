import type { NoteCalloutIcon, NoteColor } from "@veolms/contracts";
import { setBlockAttrs } from "../layoutTargets";
import { ColorSelect, GapSelect, IconField } from "./fields";
import { SettingsGroup, type BlockSettingsProps } from "./SettingsGroup";

/** A callout's icon, colour, and the gap between the icon and the text. */
export function CalloutSettings({ editor, target }: BlockSettingsProps) {
  const { attrs } = target.node;
  const set = (next: Record<string, unknown>) =>
    setBlockAttrs(editor, target.pos, next);
  return (
    <SettingsGroup title="Callout">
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
    </SettingsGroup>
  );
}
