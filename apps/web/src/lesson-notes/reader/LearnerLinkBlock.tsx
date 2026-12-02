import { lazy, Suspense } from "react";
import type { NoteLabBlock, NoteQuizBlock } from "@veolms/contracts";

// The quiz draws with the quiz screens' question view, so it loads only
// when a note has one.
const NoteQuizBlockView = lazy(() =>
  import("./NoteQuizBlock").then((module) => ({
    default: module.NoteQuizBlock,
  })),
);

/** A quiz or lab block in the learner's note. */
export function LearnerLinkBlock({
  block,
  courseId,
  lessonId,
}: {
  block: NoteQuizBlock | NoteLabBlock;
  courseId: string;
  lessonId: string;
}) {
  if (block.type === "quiz") {
    return (
      <Suspense fallback={null}>
        <NoteQuizBlockView
          key={`${lessonId}:${block.quizId}`}
          courseId={courseId}
          lessonId={lessonId}
          quizId={block.quizId}
        />
      </Suspense>
    );
  }
  // The lab block comes with the lab task.
  return null;
}
