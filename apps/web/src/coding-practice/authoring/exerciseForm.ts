import type {
  CodingExercise,
  UpdateCodingExerciseRequest,
} from "@veolms/contracts";

/** The lab as its author edits it: what a save sends. */
export type ExerciseForm = Required<
  Pick<
    UpdateCodingExerciseRequest,
    | "title"
    | "difficulty"
    | "estimatedMinutes"
    | "statement"
    | "starterFiles"
    | "solutionFiles"
    | "slowSolutionFiles"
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

export function formFrom(exercise: CodingExercise): ExerciseForm {
  const editable = exercise.editable;
  return {
    title: exercise.title,
    difficulty: exercise.difficulty,
    estimatedMinutes: exercise.estimatedMinutes,
    statement: editable.statement,
    starterFiles: editable.starterFiles,
    solutionFiles: editable.solutionFiles,
    slowSolutionFiles: editable.slowSolutionFiles ?? [],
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
