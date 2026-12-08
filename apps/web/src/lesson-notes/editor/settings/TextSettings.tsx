import type { NoteColor } from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { setBlockAttrs } from "../layoutTargets";
import { headingFold, setAnchorId, setHeadingFold } from "./commands";
import { CheckField, ChoiceButtons, ColorSelect, CommitField } from "./fields";
import {
  SettingsGroup,
  SettingsHint,
  type BlockSettingsProps,
} from "./SettingsGroup";

/** A paragraph's or a quote's colour. */
export function TextSettings({ editor, target }: BlockSettingsProps) {
  const quote = target.node.type.name === N.blockquote;
  return (
    <SettingsGroup title={quote ? "Quote" : "Paragraph"}>
      <ColorSelect
        label="Colour"
        value={(target.node.attrs.color as NoteColor | null) ?? null}
        onChange={(color) => setBlockAttrs(editor, target.pos, { color })}
      />
    </SettingsGroup>
  );
}

/** A heading's level, colour, link name, and whether it folds. */
export function HeadingSettings({ editor, target }: BlockSettingsProps) {
  const { attrs } = target.node;
  const id = (attrs.id as string | null) ?? null;
  const fold = headingFold(editor, target.pos);
  const togglePos = target.pos - 1;
  const toggle = fold.folded ? editor.state.doc.nodeAt(togglePos) : null;
  return (
    <SettingsGroup title="Heading">
      <ChoiceButtons
        label="Level"
        value={attrs.level as number}
        options={[
          [1, "Heading 1"],
          [2, "Heading 2"],
          [3, "Heading 3"],
        ]}
        onChange={(level) => setBlockAttrs(editor, target.pos, { level })}
      />
      <ColorSelect
        label="Colour"
        value={(attrs.color as NoteColor | null) ?? null}
        onChange={(color) => setBlockAttrs(editor, target.pos, { color })}
      />
      <CheckField
        label="Fold this heading"
        checked={fold.folded}
        disabled={!fold.canChange}
        onChange={(on) => setHeadingFold(editor, target.pos, on)}
      />
      <SettingsHint>
        {fold.why ?? "Learners open it to read what is under it."}
      </SettingsHint>
      {toggle ? (
        <CheckField
          label="Learners see it open at first"
          checked={toggle.attrs.open === true}
          onChange={(open) => setBlockAttrs(editor, togglePos, { open })}
        />
      ) : null}
      {id ? (
        <>
          <CommitField
            label="Link name"
            value={id}
            maxLength={80}
            onCommit={(typed) => setAnchorId(editor, target.pos, typed)}
          />
          <SettingsHint>
            A link to this heading ends in #{id}. Changing it breaks links
            already shared.
          </SettingsHint>
        </>
      ) : (
        <SettingsHint>
          The heading gets a link name once it has words.
        </SettingsHint>
      )}
    </SettingsGroup>
  );
}

/** A toggle's colour and whether learners see it open at first. */
export function ToggleSettings({ editor, target }: BlockSettingsProps) {
  const { attrs } = target.node;
  return (
    <SettingsGroup title="Toggle">
      <ColorSelect
        label="Colour"
        value={(attrs.color as NoteColor | null) ?? null}
        onChange={(color) => setBlockAttrs(editor, target.pos, { color })}
      />
      <CheckField
        label="Learners see it open at first"
        checked={attrs.open === true}
        onChange={(open) => setBlockAttrs(editor, target.pos, { open })}
      />
    </SettingsGroup>
  );
}
