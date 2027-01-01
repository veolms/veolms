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

/**
 * A lab with a big test also keeps a slow answer: right, but too slow.
 * Publishing checks that it runs out of time, so learners' slow code does too.
 */
export function SlowAnswer({
  form,
  onChange,
}: {
  form: ExerciseForm;
  onChange: (files: CodingFile[]) => void;
}) {
  // A form kept on this computer from before the slow answer has none.
  const files = form.slowSolutionFiles ?? [];
  return (
    <section aria-label="Slow answer" className="grid gap-3">
      <div>
        <h3 className="text-sm font-bold text-(--text)">Slow answer</h3>
        <p className="mt-1 text-sm leading-normal text-(--le-text-3)">
          A right but slow way to solve it. Publish checks that it runs out of
          time on a big test. Learners never see it.
        </p>
      </div>
      {files.length === 0 ? (
        <Button
          className="justify-self-start"
          onClick={() => onChange(answerFromStarter(form))}
        >
          Write the slow answer
        </Button>
      ) : (
        <FilesEditor
          files={files}
          onChange={onChange}
          withFlags={false}
          label="Slow answer files"
          accent="green"
        />
      )}
    </section>
  );
}
