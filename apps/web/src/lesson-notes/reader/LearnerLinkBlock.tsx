import { lazy, Suspense } from "react";
import type { NoteLabBlock, NoteQuizBlock } from "@veolms/contracts";

// The quiz draws with the quiz screens' question view, so it loads only
// when a note has one.
const NoteQuizBlockView = lazy(() =>
  import("./NoteQuizBlock").then((module) => ({
    default: module.NoteQuizBlock,
  })),
);

// The lab block fetches nothing until opened, and loads its editor only
// when the lab fits inside the note.
const NoteLabBlockView = lazy(() =>
  import("./NoteLabBlock").then((module) => ({
    default: module.NoteLabBlock,
  })),
);

/** A quiz or lab block in the learner's note. */
export function LearnerLinkBlock({
  block,
  courseId,
  courseSlug,
  lessonId,
}: {
  block: NoteQuizBlock | NoteLabBlock;
  courseId: string;
  courseSlug: string | undefined;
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
  return (
    <Suspense fallback={null}>
      <NoteLabBlockView
        key={`${lessonId}:${block.assignmentId}`}
        courseId={courseId}
        courseSlug={courseSlug}
        lessonId={lessonId}
        assignmentId={block.assignmentId}
      />
    </Suspense>
  );
}
