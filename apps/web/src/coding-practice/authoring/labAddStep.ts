import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  CodingExercise,
  RestoreCodingExerciseRequest,
} from "@veolms/contracts";
import { usePageHistory } from "../../editing/history";
import { getApiError } from "../../lib/api-error";
import {
  codingKeys,
  codingPracticeService,
} from "../../services/coding-practice";
import { lessonNotesKeys } from "../../services/lesson-notes";

/** Where a lab is placed, as a restore puts it back (ids kept). */
export function restoreLinksOf(
  exercise: CodingExercise,
): RestoreCodingExerciseRequest["links"] {
  return exercise.assignments.map((a) => ({
    // Notes show the lab by this id: the restore keeps it.
    id: a.id,
    lessonId: a.lessonId ?? null,
    exerciseVersionId: a.exerciseVersionId ?? null,
    required: a.required,
    noteOnly: a.noteOnly,
    solutionPolicy: a.solutionPolicy,
    solutionAfterFailedSubmits: a.solutionAfterFailedSubmits,
  }));
}

/**
 * The undo step of a lab just made (New lab, Create with AI, a note's lab
 * picker): Undo deletes it, Redo brings it back where it was made. The
 * same step works after a reload (`codingExercise.add`).
 */
export function usePushLabAdd(): (exercise: CodingExercise) => void {
  const qc = useQueryClient();
  const { pushAdd } = usePageHistory();
  return useCallback(
    (exercise: CodingExercise) => {
      const links = restoreLinksOf(exercise);
      const refresh = async () => {
        await qc.invalidateQueries({ queryKey: codingKeys.all });
        void qc.invalidateQueries({ queryKey: lessonNotesKeys.all });
      };
      pushAdd({
        label: `Lab '${exercise.title || "Untitled lab"}'`,
        part: "practice",
        thing: `lab:${exercise.id}`,
        action: {
          kind: "codingExercise.add",
          ids: { exerciseId: exercise.id },
          body: { links },
        },
        remove: async () => {
          try {
            await codingPracticeService.deleteExercise(exercise.id);
            await refresh();
            return { ok: true };
          } catch (error) {
            return { ok: false, reason: getApiError(error).message };
          }
        },
        restore: async () => {
          try {
            await codingPracticeService.restoreExercise(exercise.id, { links });
            await refresh();
            return { ok: true };
          } catch (error) {
            return { ok: false, reason: getApiError(error).message };
          }
        },
      });
    },
    [pushAdd, qc],
  );
}
