import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CodingExercise } from "@veolms/contracts";
import { sameValue, useEditorDrafts } from "../../editing/drafts";
import {
  useHistoryValue,
  usePageHistory,
  type HistoryValue,
} from "../../editing/history";
import {
  EMPTY_NAME_MESSAGE,
  usePageSave,
  usePendingValue,
} from "../../editing/save";
import { getApiError } from "../../lib/api-error";
import { codingKeys } from "../../services/coding-practice";
import { useGetThingUses } from "../../services/courses";
import { formFrom, type ExerciseForm } from "./exerciseForm";
import { useLabSaveGroup, useLabSaveHost } from "./labSaveGroups";

export { formFrom, type ExerciseForm } from "./exerciseForm";

export type SaveState = "saved" | "saving" | "unsaved" | "error";

/**
 * The exercise as its author edits it, waiting for the page's Save and
 * wired into tab-wide undo/redo history. `saveNow` saves this lab group so
 * validation, student preview, and publishing always check the saved draft.
 */
export function useExerciseForm(exercise: CodingExercise) {
  const { saveResult: savePage, queueRename } = usePageSave();
  const qc = useQueryClient();
  // The page's course: the lab may be in other courses too.
  const pageCourseId =
    useEditorDrafts()?.courseId ?? exercise.assignments[0]?.courseId ?? "";
  const getThingUses = useGetThingUses(pageCourseId);
  const { finalize } = usePageHistory();

  /** The newest saved exercise, for pending comparisons. */
  const [serverExercise, setServerExercise] = useState(exercise);
  useEffect(() => {
    setServerExercise(exercise);
  }, [exercise]);

  // The newest of the prop, this editor's copy and the cache: a Save puts
  // the lab in the cache before the prop follows, and the boxes must not
  // fall back to the text from before it.
  const cached = qc.getQueryData<CodingExercise>(
    codingKeys.exercise(exercise.id),
  );
  const newest = [exercise, cached].reduce<CodingExercise>(
    (best, candidate) =>
      candidate && candidate.updatedAt > best.updatedAt ? candidate : best,
    serverExercise,
  );
  const latest = useRef<CodingExercise>(newest);
  latest.current = newest;
  const serverForm = useMemo(() => formFrom(newest), [newest]);

  const pendingForm = usePendingValue<ExerciseForm>(`lab:${exercise.id}.form`, {
    label: `Lab '${serverForm.title}'`,
    server: serverForm,
  });
  const form = pendingForm.value ?? serverForm;
  const formRef = useRef(form);
  formRef.current = form;
  const serverFormRef = useRef(serverForm);
  serverFormRef.current = serverForm;
  /**
   * The form now, from the page's store: two writes before a render (two
   * undo applies) each build on the one before.
   */
  const currentForm = useCallback(
    () => pendingForm.peek() ?? serverFormRef.current,
    [pendingForm],
  );
  /** This editor's own writes (typing, Undo through it): steps as usual. */
  const ownWriteRef = useRef(false);
  const writeForm = useCallback(
    (next: ExerciseForm) => {
      // A write that changes nothing renders nothing: no flag left over.
      if (!sameValue(next, currentForm())) ownWriteRef.current = true;
      pendingForm.set(next);
    },
    [currentForm, pendingForm],
  );

  const isDirty = !sameValue(form, serverForm);

  // Save goes through the page's group for this lab, which outlives this
  // editor (`LabSaveGroups`); without one, this editor is the group.
  const host = useLabSaveHost();
  useEffect(() => {
    host?.track(exercise.id);
  }, [exercise.id, host]);
  const ownStatus = useLabSaveGroup(exercise.id, latest.current, !host);
  const { sending, error: saveError } = host
    ? host.status(exercise.id)
    : ownStatus;

  // The title is never empty for long and never sent empty: it goes back to
  // the saved name, with a line saying why.
  const savedTitleRef = useRef(serverForm.title);
  savedTitleRef.current = serverForm.title;
  const [nameNotice, setNameNotice] = useState<string | null>(null);
  // The name put back with the line: the line stays until the title changes
  // from it (typing), not just because it is no longer empty.
  const putBackTitleRef = useRef<string | null>(null);
  const putBackSavedTitle = useCallback(
    (say: boolean) => {
      const now = currentForm();
      if (now.title !== savedTitleRef.current)
        writeForm({ ...now, title: savedTitleRef.current });
      if (say) {
        putBackTitleRef.current = savedTitleRef.current;
        setNameNotice(EMPTY_NAME_MESSAGE);
      }
    },
    [currentForm, writeForm],
  );
  const titleBoxPath = `lab:${exercise.id}.title`;
  useEffect(() => {
    if (form.title.trim()) {
      if (form.title !== putBackTitleRef.current) setNameNotice(null);
      return;
    }
    // Being typed: leaving the box puts the name back.
    const active = document.activeElement;
    if (active?.closest(`[data-edit-path="${titleBoxPath}"]`)) return;
    putBackSavedTitle(true);
  }, [form.title, putBackSavedTitle, titleBoxPath]);

  // A lab named in notes: Save asks before renaming it. One on no lesson
  // yet (made here) is shown nowhere: the uses route does not know it.
  const labOnNoLesson = exercise.assignments.length === 0;
  useEffect(() => {
    const to = form.title.trim() || serverForm.title;
    const rename = {
      id: `lab:${exercise.id}`,
      label: "Lab",
      from: serverForm.title,
      to,
      shownIn: async () => {
        try {
          const uses = await getThingUses("lab", exercise.id);
          return {
            notes: uses.notes,
            otherLessons: Math.max(0, uses.lessons - 1),
          };
        } catch (error) {
          if (labOnNoLesson && getApiError(error).status === 404) return {};
          throw error;
        }
      },
    };
    queueRename(rename);
    // No clean-up when this editor goes: another editor of the same thing
    // may still send it, and Save asks only about renames it sends.
  }, [
    exercise.id,
    form.title,
    getThingUses,
    labOnNoLesson,
    queueRename,
    serverForm.title,
  ]);
  const change = useCallback(
    (patch: Partial<ExerciseForm>) => {
      writeForm({ ...currentForm(), ...patch });
    },
    [currentForm, writeForm],
  );

  // Record each form field in the page's undo/redo history under `lab:<id>`.
  const thing = `lab:${exercise.id}` as const;
  const setField =
    <K extends keyof ExerciseForm>(key: K) =>
    (next: ExerciseForm[K]) =>
      writeForm({ ...currentForm(), [key]: next });
  const histories: Partial<Record<keyof ExerciseForm, HistoryValue<unknown>>> =
    {};

  histories.title = useHistoryValue({
    path: `lab:${exercise.id}.title`,
    label: "Lab title",
    part: "practice",
    thing,
    value: form.title,
    server: serverForm.title,
    // An undo to an empty title puts the saved name back instead.
    apply: (title) =>
      title.trim() ? setField("title")(title) : putBackSavedTitle(true),
    kind: "text",
  });
  histories.statement = useHistoryValue({
    path: `lab:${exercise.id}.statement`,
    label: "Problem statement",
    part: "practice",
    thing,
    value: form.statement,
    server: serverForm.statement,
    apply: setField("statement"),
    kind: "text",
  });
  histories.starterFiles = useHistoryValue({
    path: `lab:${exercise.id}.starterFiles`,
    label: "Starter code",
    part: "practice",
    thing,
    value: form.starterFiles,
    server: serverForm.starterFiles,
    apply: setField("starterFiles"),
    kind: "text",
  });
  histories.solutionFiles = useHistoryValue({
    path: `lab:${exercise.id}.solutionFiles`,
    label: "Lab answer",
    part: "practice",
    thing,
    value: form.solutionFiles,
    server: serverForm.solutionFiles,
    apply: setField("solutionFiles"),
    kind: "text",
  });
  histories.slowSolutionFiles = useHistoryValue({
    path: `lab:${exercise.id}.slowSolutionFiles`,
    label: "Lab slow answer",
    part: "practice",
    thing,
    value: form.slowSolutionFiles,
    server: serverForm.slowSolutionFiles,
    apply: setField("slowSolutionFiles"),
    kind: "text",
  });
  histories.tests = useHistoryValue({
    path: `lab:${exercise.id}.tests`,
    label: "Lab tests",
    part: "practice",
    thing,
    value: form.tests,
    server: serverForm.tests,
    apply: setField("tests"),
    kind: "text",
  });
  histories.hints = useHistoryValue({
    path: `lab:${exercise.id}.hints`,
    label: "Lab hints",
    part: "practice",
    thing,
    value: form.hints,
    server: serverForm.hints,
    apply: setField("hints"),
    kind: "text",
  });
  histories.editorial = useHistoryValue({
    path: `lab:${exercise.id}.editorial`,
    label: "Lab editorial",
    part: "practice",
    thing,
    value: form.editorial,
    server: serverForm.editorial,
    apply: setField("editorial"),
    kind: "text",
  });
  histories.difficulty = useHistoryValue({
    path: `lab:${exercise.id}.difficulty`,
    label: "Lab difficulty",
    part: "practice",
    thing,
    value: form.difficulty,
    server: serverForm.difficulty,
    apply: setField("difficulty"),
    kind: "step",
  });
  histories.estimatedMinutes = useHistoryValue({
    path: `lab:${exercise.id}.estimatedMinutes`,
    label: "Lab time",
    part: "practice",
    thing,
    value: form.estimatedMinutes,
    server: serverForm.estimatedMinutes,
    apply: setField("estimatedMinutes"),
    kind: "step",
  });
  histories.entry = useHistoryValue({
    path: `lab:${exercise.id}.entry`,
    label: "Lab entry",
    part: "practice",
    thing,
    value: form.entry,
    server: serverForm.entry,
    apply: setField("entry"),
    kind: "step",
  });
  histories.settings = useHistoryValue({
    path: `lab:${exercise.id}.settings`,
    label: "Lab settings",
    part: "practice",
    thing,
    value: form.settings,
    server: serverForm.settings,
    apply: setField("settings"),
    kind: "step",
  });
  histories.topics = useHistoryValue({
    path: `lab:${exercise.id}.topics`,
    label: "Lab topics",
    part: "practice",
    thing,
    value: form.topics,
    server: serverForm.topics,
    apply: setField("topics"),
    kind: "step",
  });
  histories.solutionPolicy = useHistoryValue({
    path: `lab:${exercise.id}.solutionPolicy`,
    label: "Answer reveal rule",
    part: "practice",
    thing,
    value: form.solutionPolicy,
    server: serverForm.solutionPolicy,
    apply: setField("solutionPolicy"),
    kind: "step",
  });
  histories.solutionAfterFailedSubmits = useHistoryValue({
    path: `lab:${exercise.id}.solutionAfterFailedSubmits`,
    label: "Answer reveal tries",
    part: "practice",
    thing,
    value: form.solutionAfterFailedSubmits,
    server: serverForm.solutionAfterFailedSubmits,
    apply: setField("solutionAfterFailedSubmits"),
    kind: "step",
  });

  // A save the server tidied (a trimmed name) changes the boxes without
  // the person: the bases move with it before the history sees a step.
  // The rule: a box that lands on the saved value without this editor
  // writing it (a save forgot the sent form, Discard) is no step.
  const shownRef = useRef(form);
  useLayoutEffect(() => {
    const before = shownRef.current;
    shownRef.current = form;
    const own = ownWriteRef.current;
    ownWriteRef.current = false;
    if (own) return;
    for (const key of Object.keys(form) as (keyof ExerciseForm)[]) {
      if (
        !sameValue(before[key], form[key]) &&
        sameValue(form[key], serverForm[key])
      )
        histories[key]?.rebase(form[key]);
    }
  });

  /**
   * Saves this lab through the page's save queue and resolves with it;
   * `"cancelled"` when the person chose Cancel on Save's question.
   */
  const saveNow = useCallback(async (): Promise<
    CodingExercise | "cancelled" | null
  > => {
    const result = await savePage({ groups: [`lab:${exercise.id}`] });
    if (result === "cancelled") return "cancelled";
    if (result !== "saved") return null;
    // The save put the lab in the cache; this render may not have it yet.
    return (
      qc.getQueryData<CodingExercise>(codingKeys.exercise(exercise.id)) ??
      latest.current
    );
  }, [exercise.id, qc, savePage]);

  const finalizeHistory = useCallback(() => {
    finalize(`lab:${exercise.id}`);
  }, [exercise.id, finalize]);

  const saveState: SaveState = sending
    ? "saving"
    : saveError
      ? "error"
      : isDirty
        ? "unsaved"
        : "saved";

  return {
    form,
    change,
    saveState,
    saveError,
    saveNow,
    isDirty,
    finalizeHistory,
    // Forgets the unsaved form and its kept record (a sent delete).
    clearPending: () => pendingForm.set(undefined),
    /** The title box's Escape and leaving, and the line they show. */
    titleBox: {
      notice: nameNotice,
      done: () => {
        if (!formRef.current.title.trim()) putBackSavedTitle(true);
      },
      escape: () => putBackSavedTitle(false),
    },
  };
}
