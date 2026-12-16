import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CodingExercise,
  UpdateCodingExerciseRequest,
} from "@veolms/contracts";
import { sameValue, useKeptValue } from "../../editing/drafts";
import { getApiError } from "../../lib/api-error";
import { useUpdateCodingExercise } from "../../services/coding-practice";

export type ExerciseForm = Required<
  Pick<
    UpdateCodingExerciseRequest,
    | "title"
    | "difficulty"
    | "estimatedMinutes"
    | "statement"
    | "starterFiles"
    | "solutionFiles"
    | "entry"
    | "tests"
    | "hints"
    | "settings"
    | "editorial"
    | "topics"
    | "solutionPolicy"
    | "solutionAfterFailedSubmits"
  >
>;

const AUTOSAVE_DELAY_MS = 1_200;

export function formFrom(exercise: CodingExercise): ExerciseForm {
  const editable = exercise.editable;
  return {
    title: exercise.title,
    difficulty: exercise.difficulty,
    estimatedMinutes: exercise.estimatedMinutes,
    statement: editable.statement,
    starterFiles: editable.starterFiles,
    solutionFiles: editable.solutionFiles,
    entry: editable.entry,
    tests: editable.tests,
    hints: editable.hints,
    settings: editable.settings,
    editorial: editable.editorial,
    topics: exercise.topics,
    // The rule is per lecture; a question is on one lecture.
    solutionPolicy:
      exercise.assignments[0]?.solutionPolicy ?? "after_failed_submits",
    solutionAfterFailedSubmits:
      exercise.assignments[0]?.solutionAfterFailedSubmits ?? 3,
  };
}

export type SaveState = "saved" | "saving" | "unsaved" | "error";

/**
 * The exercise as its author edits it, saved a moment after each change
 * (as the course editor autosaves). `saveNow` waits for everything typed
 * so far to be on the server: validation and publishing check the saved
 * version's fingerprint. Until the server has it, what is typed is also
 * kept on this computer and offered back if the page closes first; a kept
 * value put back waits for Keep before it is sent.
 */
export function useExerciseForm(exercise: CodingExercise) {
  const update = useUpdateCodingExercise();
  const [form, setForm] = useState<ExerciseForm>(() => formFrom(exercise));
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const formRef = useRef(form);
  formRef.current = form;
  const dirty = useRef(false);
  const inFlight = useRef<Promise<CodingExercise | null> | null>(null);
  const latest = useRef<CodingExercise>(exercise);
  /** The newest saved exercise, for the kept copy to compare against. */
  const [serverExercise, setServerExercise] = useState(exercise);
  const serverForm = useMemo(() => formFrom(serverExercise), [serverExercise]);

  const kept = useKeptValue<ExerciseForm>({
    path: `lab:${exercise.id}.form`,
    label: `Lab '${serverForm.title}'`,
    value: form,
    server: serverForm,
    stamp: serverExercise.updatedAt,
    // Code: an indent added at the start of a file is typing, not padding.
    exact: true,
    // Put back (or the saved one again on Discard): sent once the restore
    // notice is answered.
    apply: (next) => {
      setForm(next);
      dirty.current = !sameValue(next, formFrom(latest.current));
      setSaveState(dirty.current ? "unsaved" : "saved");
    },
  });
  const confirmKept = useRef(kept.confirmSaved);
  confirmKept.current = kept.confirmSaved;
  const heldRef = useRef(kept.held);
  heldRef.current = kept.held;

  // Saved by something other than this form (Publish): the baseline moves
  // to it, or the next kept edit would start from the old version time and
  // read as "someone saved" after a reload. A form with nothing unsaved
  // shows the new version, as a reload would; typed text is never replaced.
  useEffect(() => {
    if (exercise.updatedAt <= latest.current.updatedAt) return;
    if (dirty.current || inFlight.current) return;
    latest.current = exercise;
    setServerExercise(exercise);
    setForm(formFrom(exercise));
  }, [exercise]);

  const send = useCallback(async (): Promise<CodingExercise | null> => {
    if (inFlight.current) await inFlight.current;
    if (!dirty.current) return latest.current;
    // Every way to save (the timer, Check tests, Publish, Try as student, AI
    // revise) comes through here: a value put back waits for Keep, and the
    // caller gets null, as for a failed save, so it does not go on.
    if (heldRef.current) return null;
    dirty.current = false;
    setSaveState("saving");
    const payload = formRef.current;
    const request = update
      .mutateAsync({ exerciseId: exercise.id, payload })
      .then((saved) => {
        latest.current = saved;
        setServerExercise(saved);
        confirmKept.current(payload, saved.updatedAt);
        setSaveError(null);
        setSaveState(dirty.current ? "unsaved" : "saved");
        return saved;
      })
      .catch((error: unknown) => {
        dirty.current = true;
        setSaveError(getApiError(error).message);
        setSaveState("error");
        return null;
      })
      .finally(() => {
        inFlight.current = null;
      });
    inFlight.current = request;
    return await request;
  }, [exercise.id, update]);

  const change = useCallback((patch: Partial<ExerciseForm>) => {
    setForm((current) => ({ ...current, ...patch }));
    dirty.current = true;
    setSaveState("unsaved");
  }, []);

  useEffect(() => {
    if (saveState !== "unsaved" || kept.held) return undefined;
    const timer = window.setTimeout(() => void send(), AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [form, kept.held, saveState, send]);

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty.current && !inFlight.current) return;
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  /** Saves what is typed and resolves with the saved exercise. */
  const saveNow = useCallback(async () => {
    const saved = await send();
    return saved ?? (dirty.current ? null : latest.current);
  }, [send]);

  return { form, change, saveState, saveError, saveNow, held: kept.held };
}
