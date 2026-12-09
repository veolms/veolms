import type { CodingExerciseKind, NoteLinkProblem } from "@veolms/contracts";

/** Why a quiz or lab cannot be shown, in words that finish "can't be shown: ". */
export const NOTE_LINK_PROBLEM_REASON: Record<NoteLinkProblem, string> = {
  graded: "it is now a graded quiz",
  unpublished: "it is not published",
  deleted: "it was deleted",
  too_many_questions: "it has more than 5 questions",
  short_answer: "it has a written-answer question",
  other_lesson: "it belongs to another lesson",
  duplicate: "it is already in this note",
};

export function noteLinkProblemReason(problem: string): string {
  return (
    NOTE_LINK_PROBLEM_REASON[problem as NoteLinkProblem] ??
    "it cannot be used here"
  );
}

/** What kind of lab a lab block links to, as the editor words it. */
export const NOTE_LAB_KIND_WORDS: Record<CodingExerciseKind, string> = {
  function: "Function lab",
  node: "Node.js lab",
  web: "Web page lab",
  react: "React lab",
};
