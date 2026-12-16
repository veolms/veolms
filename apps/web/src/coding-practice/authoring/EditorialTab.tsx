import { useState, type ReactNode } from "react";
import { LockKeyOpenIcon as LockKeyOpen } from "@phosphor-icons/react/LockKeyOpen";
import { CODING_LIMITS } from "@veolms/contracts";
import { ChoiceButtons } from "../../components/lesson-editor/ChoiceButtons";
import { LessonDescriptionEditor } from "../../courses/CourseDescriptionEditor";
import { PracticeMarkdown } from "../shared/PracticeMarkdown";
import { PlainStrip } from "./PlainStrip";
import type { ExerciseForm } from "./useExerciseForm";

type EditorialView = "write" | "preview";

const VIEW_OPTIONS: { value: EditorialView; label: string }[] = [
  { value: "write", label: "Write" },
  { value: "preview", label: "Preview" },
];

/** When learners can open the editorial, in words, from the lab's rule. */
function opensWhen(form: ExerciseForm): ReactNode {
  const rule = (words: string) => (
    <strong className="font-semibold text-(--text)">{words}</strong>
  );
  switch (form.solutionPolicy) {
    case "after_failed_submits": {
      const count = form.solutionAfterFailedSubmits;
      return (
        <>
          Learners can open it{" "}
          {rule(
            `after ${count} failed ${count === 1 ? "submit" : "submits"}, or a pass`,
          )}
          .
        </>
      );
    }
    case "after_pass":
      return <>Learners can open it {rule("only after they pass")}.</>;
    case "always":
      return <>Learners can open it {rule("any time")}.</>;
    case "never":
      return <>Learners {rule("never")} see it.</>;
  }
}

/**
 * The Editorial tab: when learners can open it (from Settings, with a way
 * there), then the text, written or previewed as learners will see it.
 */
export function EditorialTab({
  exerciseId,
  form,
  change,
  onOpenSettings,
}: {
  exerciseId: string;
  form: ExerciseForm;
  change: (patch: Partial<ExerciseForm>) => void;
  /** Opens the Settings tab, where the rule is set. */
  onOpenSettings: () => void;
}) {
  const [view, setView] = useState<EditorialView>("write");
  return (
    <div className="grid gap-3">
      <PlainStrip
        icon={<LockKeyOpen size={17} className="text-(--le-text-4)" />}
        trailing={
          <button
            type="button"
            onClick={onOpenSettings}
            className="cursor-pointer rounded text-[0.8125rem] font-semibold text-(--accent-ink,var(--accent)) underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          >
            Change in Settings
          </button>
        }
      >
        {opensWhen(form)}
      </PlainStrip>
      <ChoiceButtons
        label="Editorial view"
        value={view}
        onChange={setView}
        options={VIEW_OPTIONS}
      />
      <div hidden={view !== "write"}>
        <LessonDescriptionEditor
          id={`practice-editorial-${exerciseId}`}
          label="Editorial"
          placeholder="## Approach&#10;Explain the idea step by step, then show the code."
          value={form.editorial}
          onChange={(editorial) => change({ editorial })}
          maxLength={CODING_LIMITS.maxEditorialChars}
          toolsOnTop
        />
      </div>
      <section
        hidden={view !== "preview"}
        aria-label="Editorial preview"
        className="min-h-36 rounded-[10px] border border-(--le-field-line) bg-(--le-field) px-4 py-3.5"
      >
        {form.editorial.trim() ? (
          <PracticeMarkdown text={form.editorial} label="Editorial" />
        ) : (
          <p className="text-sm text-(--le-text-3)">
            Nothing to preview yet. Write the editorial first.
          </p>
        )}
      </section>
    </div>
  );
}
