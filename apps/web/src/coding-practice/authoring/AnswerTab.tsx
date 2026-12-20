import { LockKeyIcon as LockKey } from "@phosphor-icons/react/LockKey";
import type { CodingFile } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { answerFromStarter } from "./answer";
import { FilesEditor } from "./FilesEditor";
import { PlainStrip } from "./PlainStrip";
import type { ExerciseForm } from "./useExerciseForm";

/**
 * The Answer tab: the author writes a correct answer here instead of in
 * the starter code. Only staff see it; it proves the tests accept a right
 * answer (Try it, Check tests and Publish run them on it).
 */
export function AnswerTab({
  form,
  onChange,
}: {
  form: ExerciseForm;
  onChange: (files: CodingFile[]) => void;
}) {
  return (
    <div className="grid gap-3">
      <PlainStrip
        icon={
          <LockKey size={17} weight="bold" className="text-(--status-live)" />
        }
      >
        Write it here, not in the starter code. Your tests must pass on it and
        fail on the starter code.
      </PlainStrip>
      {form.solutionFiles.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-(--le-field-line) bg-(--le-field) px-4 py-6">
          <p className="text-sm text-(--le-text-2)">
            No answer yet. Start from a copy of the starter code and complete
            it.
          </p>
          <Button onClick={() => onChange(answerFromStarter(form))}>
            Write the answer
          </Button>
        </div>
      ) : (
        <FilesEditor
          files={form.solutionFiles}
          onChange={onChange}
          withFlags={false}
          label="Answer files"
          accent="green"
        />
      )}
    </div>
  );
}
