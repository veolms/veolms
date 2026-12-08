import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { entryFor, ordinalOf } from "../NoteLinkCards";
import { useNoteLinkContext } from "../NoteLinkContext";
import {
  NOTE_LAB_KIND_WORDS,
  noteLinkProblemReason,
} from "../noteLinkProblems";
import { SMALL_BUTTON_CLASS } from "./fields";
import {
  SettingsGroup,
  SettingsHint,
  type BlockSettingsProps,
} from "./SettingsGroup";

/** The lab a lab block shows: change it, or edit it here. */
export function LabSettings({
  editor,
  target,
  onEditLab,
  onChangeLab,
}: BlockSettingsProps & {
  onEditLab: (assignmentId: string) => void;
  onChangeLab: () => void;
}) {
  const context = useNoteLinkContext();
  const assignmentId = String(target.node.attrs.assignmentId ?? "");
  const entry = entryFor(
    context?.links?.labs,
    (item) => item.assignmentId,
    assignmentId,
    ordinalOf(editor, () => target.pos, N.lab),
  );
  return (
    <SettingsGroup title="Lab">
      {entry ? (
        <div className="flex flex-col gap-0.5">
          <p className="text-sm font-semibold text-(--text)">
            {entry.title ?? "Lab"}
          </p>
          {entry.kind ? (
            <p className="text-xs text-(--text-secondary)">
              {NOTE_LAB_KIND_WORDS[entry.kind]}
            </p>
          ) : null}
        </div>
      ) : (
        <SettingsHint>
          {context?.failed
            ? "This lab could not be checked."
            : context?.loading
              ? "Loading lab…"
              : "This lab's title and kind aren't shown here."}
        </SettingsHint>
      )}
      {entry?.problem ? (
        <p className="rounded-lg bg-amber-500/12 px-2.5 py-1.5 text-xs text-(--text)">
          This lab can&apos;t be shown: {noteLinkProblemReason(entry.problem)}.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={onChangeLab}
          className={SMALL_BUTTON_CLASS}
        >
          Change lab
        </button>
        <button
          type="button"
          onClick={() => onEditLab(assignmentId)}
          className={SMALL_BUTTON_CLASS}
        >
          Edit lab here
        </button>
      </div>
    </SettingsGroup>
  );
}
