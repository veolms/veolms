import type { NoteLinks } from "@veolms/contracts";
import { walkNoteBlocks } from "@veolms/lesson-notes";
import { useLessonNoteDraft, useNoteLinks } from "../../services/lesson-notes";

/**
 * The quizzes and labs the lesson's saved note holds, each once, in the
 * note's order, with the server's answer about each. Every count on the
 * Edit lesson page reads this one answer, so no two of them can disagree.
 * `enabled` false does not ask for the note itself; once the note is
 * loaded (the notes editor or the Quiz part asked for it), its links are.
 */
export function useSavedNoteLinks(
  courseId: string,
  lessonId: string,
  enabled: boolean,
): {
  quizIds: string[];
  assignmentIds: string[];
  links: NoteLinks | undefined;
  /** The note's quizzes, minus the ones deleted since. */
  liveQuizIds: string[];
  /** The note's labs, minus the ones deleted since. */
  liveAssignmentIds: string[];
  isPending: boolean;
} {
  const draft = useLessonNoteDraft(courseId, lessonId, { enabled });
  const quizIds: string[] = [];
  const assignmentIds: string[] = [];
  walkNoteBlocks(draft.data?.doc.blocks ?? [], (block) => {
    if (block.type === "quiz" && !quizIds.includes(block.quizId))
      quizIds.push(block.quizId);
    if (block.type === "lab" && !assignmentIds.includes(block.assignmentId))
      assignmentIds.push(block.assignmentId);
  });
  const links = useNoteLinks(
    courseId,
    lessonId,
    { quizIds, assignmentIds },
    { enabled: enabled || draft.data != null },
  );
  // A quiz or lab is counted until the server says it is gone.
  const liveQuizIds = quizIds.filter(
    (quizId) =>
      links.data?.quizzes.find((item) => item.quizId === quizId)?.problem !==
      "deleted",
  );
  const liveAssignmentIds = assignmentIds.filter(
    (assignmentId) =>
      links.data?.labs.find((item) => item.assignmentId === assignmentId)
        ?.problem !== "deleted",
  );
  return {
    quizIds,
    assignmentIds,
    links: links.data,
    liveQuizIds,
    liveAssignmentIds,
    isPending: draft.isPending,
  };
}
