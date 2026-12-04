import type { NoteInline } from "@veolms/contracts";
import { useId } from "react";
import { setBlockAttrs } from "../layoutTargets";
import {
  CaptionField,
  CheckField,
  CODE_LANGUAGES,
  FIELD_CLASS,
} from "./fields";
import { SettingsGroup, type BlockSettingsProps } from "./SettingsGroup";

/** A code block's language, wrapping and caption. */
export function CodeSettings({ editor, target }: BlockSettingsProps) {
  const listId = useId();
  const { attrs } = target.node;
  const set = (next: Record<string, unknown>) =>
    setBlockAttrs(editor, target.pos, next);
  return (
    <SettingsGroup title="Code">
      <label className="flex flex-col gap-1 text-xs font-semibold text-(--muted)">
        Language
        <input
          list={listId}
          value={(attrs.language as string | null) ?? ""}
          maxLength={40}
          onChange={(event) =>
            set({ language: event.target.value.toLowerCase() })
          }
          className={FIELD_CLASS}
        />
        <datalist id={listId}>
          {CODE_LANGUAGES.map((language) => (
            <option key={language} value={language} />
          ))}
        </datalist>
      </label>
      <CheckField
        label="Wrap long lines"
        checked={attrs.wrap === true}
        onChange={(wrap) => set({ wrap })}
      />
      <CaptionField
        caption={(attrs.caption as NoteInline[] | null) ?? null}
        onChange={(caption) => set({ caption })}
      />
    </SettingsGroup>
  );
}
