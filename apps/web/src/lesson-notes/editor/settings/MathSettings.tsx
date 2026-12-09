import type { NoteMathBlock as NoteMathBlockData } from "@veolms/contracts";
import { useEffect, useState } from "react";
import { NoteMathBlock } from "../../blocks";
import { setBlockAttrs } from "../layoutTargets";
import { Field, TEXTAREA_CLASS } from "./fields";
import {
  SettingsGroup,
  SettingsHint,
  type BlockSettingsProps,
} from "./SettingsGroup";

/** An equation's formula (LaTeX), with a live preview. */
export function MathSettings({ editor, target }: BlockSettingsProps) {
  const latex = (target.node.attrs.latex as string) ?? "";
  const [typed, setTyped] = useState(latex);
  useEffect(() => setTyped(latex), [latex]);
  const empty = typed.trim().length === 0;
  const preview: NoteMathBlockData = { type: "math", latex: typed };
  return (
    <SettingsGroup title="Equation">
      <Field label="Formula (LaTeX)">
        <textarea
          value={typed}
          maxLength={10_000}
          spellCheck={false}
          aria-invalid={empty ? true : undefined}
          onChange={(event) => {
            const value = event.target.value;
            setTyped(value);
            // The note keeps an equation only with a formula.
            if (value.trim()) {
              setBlockAttrs(editor, target.pos, { latex: value });
            }
          }}
          className={`${TEXTAREA_CLASS} font-mono`}
        />
      </Field>
      {empty ? (
        <SettingsHint>
          An equation needs a formula. The last one stays until you write
          another.
        </SettingsHint>
      ) : (
        <div aria-label="Preview" className="overflow-x-auto">
          <NoteMathBlock block={preview} />
        </div>
      )}
    </SettingsGroup>
  );
}
