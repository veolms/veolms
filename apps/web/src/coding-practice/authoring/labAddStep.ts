import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CodingExercise } from "@veolms/contracts";
import { usePageHistory } from "../../editing/history";
import { getApiError } from "../../lib/api-error";
import {
  codingKeys,
  codingPracticeService,
} from "../../services/coding-practice";
import { lessonNotesKeys } from "../../services/lesson-notes";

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
            // No placements sent: the server keeps them while the lab is
            // deleted, so a change made since stays as it is.
            await codingPracticeService.restoreExercise(exercise.id, {});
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
