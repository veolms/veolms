import { useMemo } from "react";
import { Link } from "react-router";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { FOCUS_RING } from "../../coding-practice/shared/ui";
import { getCoursePlayerPath } from "../../learning/coursePlayerNavigation";
import {
  LearnerNoteMediaContext,
  LearnerNoteMediaImage,
} from "../../lesson-notes/reader/LearnerNoteMediaImage";
import { NoteRenderer } from "../../lesson-notes/reader/NoteRenderer";
import { useLearnerLessonNote } from "../../services/lesson-notes";

/** A lesson's text, read beside the code. Its quizzes and labs stay out. */
export default function LessonText({
  courseId,
  courseSlug,
  lessonId,
}: {
  courseId: string;
  courseSlug: string;
  lessonId: string;
}) {
  const note = useLearnerLessonNote(courseId, lessonId);
  const media = useMemo(() => ({ courseId, lessonId }), [courseId, lessonId]);
  if (note.isPending) return <LoadingSpinnerIcon size={20} />;
  if (!note.data?.doc)
    return (
      <p>
        {note.error && note.error.status !== 404
          ? "We could not load the lesson. "
          : "This lesson has no text to read here. "}
        <Link
          to={getCoursePlayerPath(courseSlug, lessonId)}
          className={`rounded font-semibold text-(--text) underline underline-offset-2 ${FOCUS_RING}`}
        >
          Open the lesson
        </Link>
      </p>
    );
  return (
    <LearnerNoteMediaContext.Provider value={media}>
      <NoteRenderer
        doc={note.data.doc}
        MediaImage={LearnerNoteMediaImage}
        renderLinkBlock={() => null}
      />
    </LearnerNoteMediaContext.Provider>
  );
}
