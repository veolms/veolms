import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { CodingExercise } from "@veolms/contracts";
import { usePageHistory } from "../../editing/history";
import {
  sameValue,
  useEditorDrafts,
  useKeptRecords,
} from "../../editing/drafts";
import {
  useChangeGroup,
  usePageSave,
  usePendingValue,
  type SaveOutcome,
} from "../../editing/save";
import { getApiError } from "../../lib/api-error";
import {
  useCodingExercise,
  useCourseCodingExercises,
  useUpdateCodingExercise,
} from "../../services/coding-practice";
import { formFrom, type ExerciseForm } from "./exerciseForm";

/** One lab's own Save: sending now, or why it last failed. */
export interface LabSaveStatus {
  sending: boolean;
  error: string | null;
}

const IDLE: LabSaveStatus = { sending: false, error: null };

interface LabSaveGroupResult extends LabSaveStatus {
  /** Drops the unsaved form and its kept record. */
  forget: () => void;
}

interface LabSaveHost {
  /** An editor of this lab opened: its changes are in Save from now on. */
  track(exerciseId: string): void;
  status(exerciseId: string): LabSaveStatus;
  /**
   * Puts a lab's delete in Undo and Redo from here, not from the lab's own
   * editor: the editor closes at once (another lab opens), and Redo must
   * still be able to choose the lab for deletion again.
   */
  pushPendingDelete: ReturnType<typeof usePageHistory>["pushPendingDelete"];
}

const LabSaveContext = createContext<LabSaveHost | null>(null);

/** The page's lab Saves, when the page has them (`LabSaveGroups`). */
export function useLabSaveHost(): LabSaveHost | null {
  return useContext(LabSaveContext);
}

/**
 * One Save group per lab with changes, for the whole page: a lab's
 * changes stay in Save after its editor closes (another lab opened, the
 * note's panel shut), so Save sends every lab and leaving asks. A lab
 * counts once an editor of it opened, or once it has work kept on this
 * computer (its kept work comes back with it).
 */
export function LabSaveGroups({ children }: { children: ReactNode }) {
  const drafts = useEditorDrafts();
  const [tracked, setTracked] = useState<ReadonlySet<string>>(() => new Set());
  const [statuses, setStatuses] = useState<ReadonlyMap<string, LabSaveStatus>>(
    () => new Map(),
  );

  // Deleted for good (its add undone, its delete sent): no group and no
  // query, until the course has it again (Redo brought it back).
  const [gone, setGone] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  // Kept work of a lab on this lesson; one no longer on it is set aside
  // ("was deleted"), not sent.
  const kept = useKeptRecords("lab:");
  const courseLabs = useCourseCodingExercises(drafts?.courseId, {
    enabled: kept.length > 0 || gone.size > 0,
  });
  const courseLabIds = useMemo(
    () => new Set((courseLabs.data ?? []).map((lab) => lab.id)),
    [courseLabs.data],
  );
  // Only a list fetched after the drop says so: the one from before still
  // has the lab.
  const back = [...gone]
    .filter(
      ([exerciseId, droppedAt]) =>
        courseLabIds.has(exerciseId) && courseLabs.dataUpdatedAt > droppedAt,
    )
    .map(([exerciseId]) => exerciseId);
  if (back.length > 0)
    setGone((prev) => {
      const next = new Map(prev);
      for (const exerciseId of back) next.delete(exerciseId);
      return next;
    });
  const keptIds = useMemo(() => {
    const onLesson = new Set(
      (courseLabs.data ?? [])
        .filter((lab) =>
          lab.lectures.some((lecture) => lecture.lessonId === drafts?.lessonId),
        )
        .map((lab) => lab.id),
    );
    return kept
      .map((record) => record.path.slice("lab:".length).split(".")[0]!)
      .filter((id) => onLesson.has(id));
  }, [courseLabs.data, drafts?.lessonId, kept]);

  const track = useCallback((exerciseId: string) => {
    setTracked((prev) =>
      prev.has(exerciseId) ? prev : new Set(prev).add(exerciseId),
    );
  }, []);
  const drop = useCallback((exerciseId: string) => {
    setGone((prev) =>
      prev.has(exerciseId) ? prev : new Map(prev).set(exerciseId, Date.now()),
    );
  }, []);
  const report = useCallback((exerciseId: string, next: LabSaveStatus) => {
    setStatuses((prev) => {
      const now = prev.get(exerciseId) ?? IDLE;
      if (now.sending === next.sending && now.error === next.error) return prev;
      return new Map(prev).set(exerciseId, next);
    });
  }, []);
  const { pushPendingDelete } = usePageHistory();
  const host = useMemo<LabSaveHost>(
    () => ({
      track,
      status: (exerciseId) => statuses.get(exerciseId) ?? IDLE,
      pushPendingDelete,
    }),
    [pushPendingDelete, statuses, track],
  );

  const ids = [...new Set([...tracked, ...keptIds])].filter(
    (exerciseId) => !gone.has(exerciseId),
  );
  return (
    <LabSaveContext.Provider value={host}>
      {ids.map((exerciseId) => (
        <LabSaveGroup
          key={exerciseId}
          exerciseId={exerciseId}
          report={report}
          onGone={drop}
        />
      ))}
      {children}
    </LabSaveContext.Provider>
  );
}

function LabSaveGroup({
  exerciseId,
  report,
  onGone,
}: {
  exerciseId: string;
  report: (exerciseId: string, status: LabSaveStatus) => void;
  onGone: (exerciseId: string) => void;
}) {
  const exercise = useCodingExercise(exerciseId);
  // The server no longer has it: its unsaved form has nowhere to go. Only
  // an answer that came after this group mounted counts: a lab brought back
  // (Redo, Undo of a delete) still holds its old 404 while it refetches.
  const [mountedAt] = useState(() => Date.now());
  const gone =
    exercise.isError &&
    exercise.errorUpdatedAt >= mountedAt &&
    getApiError(exercise.error).status === 404;
  const { sending, error, forget } = useLabSaveGroup(
    exerciseId,
    exercise.data,
    !gone,
  );
  useEffect(() => {
    report(exerciseId, { sending, error });
  }, [error, exerciseId, report, sending]);
  useEffect(() => {
    if (!gone) return;
    forget();
    onGone(exerciseId);
  }, [exerciseId, forget, gone, onGone]);
  return null;
}

/**
 * The Save group of one lab: its unsaved form (the page's one slot for
 * it) goes out with `updateExercise`. What was typed while it was sent
 * stays unsaved. A lab waiting to be deleted sends nothing.
 */
export function useLabSaveGroup(
  exerciseId: string,
  exercise: CodingExercise | undefined,
  active: boolean,
): LabSaveGroupResult {
  const update = useUpdateCodingExercise();
  const { queuedDeletes } = usePageSave();
  const serverForm = useMemo(
    () => (exercise ? formFrom(exercise) : undefined),
    [exercise],
  );
  const pending = usePendingValue<ExerciseForm>(`lab:${exerciseId}.form`, {
    label: `Lab '${serverForm?.title ?? "Lab"}'`,
    server: serverForm,
  });
  const serverRef = useRef(serverForm);
  serverRef.current = serverForm;
  const [status, setStatus] = useState<LabSaveStatus>(IDLE);
  const savedRef = useRef<{ sent: ExerciseForm; updatedAt: string } | null>(
    null,
  );
  // The saved lab is here: only what was sent is saved, so typing since
  // then stays unsaved.
  useLayoutEffect(() => {
    const done = savedRef.current;
    if (!done || !exercise || exercise.updatedAt < done.updatedAt) return;
    savedRef.current = null;
    if (sameValue(pending.peek(), done.sent)) pending.set(undefined);
  });

  // Deletion chosen after this Save was planned: the lab is not updated.
  const waitingDeleteRef = useRef(false);

  const send = useCallback(async (): Promise<SaveOutcome> => {
    const sent = pending.peek();
    const saved = serverRef.current;
    if (sent === undefined || !saved || waitingDeleteRef.current)
      return { ok: true };
    // Saved while the name box was empty: the saved name stays.
    const payload = sent.title.trim() ? sent : { ...sent, title: saved.title };
    if (sameValue(payload, saved)) {
      if (sameValue(pending.peek(), sent)) pending.set(undefined);
      return { ok: true };
    }
    setStatus({ sending: true, error: null });
    try {
      const saved = await update.mutateAsync({ exerciseId, payload });
      // Forgotten once this group has the saved lab (below), so no editor
      // falls back to the text from before the save.
      savedRef.current = { sent, updatedAt: saved.updatedAt };
      setStatus(IDLE);
      return { ok: true };
    } catch (error: unknown) {
      const reason = getApiError(error).message;
      setStatus({ sending: false, error: reason });
      return { ok: false, reason };
    }
  }, [exerciseId, pending, update]);

  const waitingDelete = queuedDeletes.has(`lab:${exerciseId}`);
  waitingDeleteRef.current = waitingDelete;
  const isDirty =
    serverForm !== undefined &&
    pending.value !== undefined &&
    !sameValue(pending.value, serverForm);
  // Back at the saved value: an earlier failure no longer applies.
  if (!isDirty && status.error && !status.sending) setStatus(IDLE);

  useChangeGroup(
    active && serverForm
      ? {
          id: `lab:${exerciseId}`,
          label: `Lab '${pending.value?.title.trim() || serverForm.title}'`,
          part: "practice",
          order: 40,
          unsaved: isDirty && !waitingDelete ? [`lab:${exerciseId}.form`] : [],
          problem: null,
          save: send,
        }
      : null,
  );
  const forget = useCallback(() => pending.set(undefined), [pending]);
  return useMemo(() => ({ ...status, forget }), [forget, status]);
}
