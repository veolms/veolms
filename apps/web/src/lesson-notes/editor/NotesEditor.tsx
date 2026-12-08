import { useState } from "react";
import { Button } from "../../components/Button";
import { getApiError } from "../../lib/api-error";
import { useLessonNoteDraft } from "../../services/lesson-notes";
import {
  NotesEditorSession,
  type NotesEditorSessionProps,
} from "./NotesEditorSession";
import { NotesPageFrame } from "./NotesPageFrame";

export interface NotesEditorProps extends Pick<
  NotesEditorSessionProps,
  | "layout"
  | "onEditQuiz"
  | "onEditLab"
  | "lessonTitle"
  | "canManagePractice"
  | "pageChrome"
  | "autoFocus"
  | "onAutoFocused"
  | "shown"
> {
  courseId: string;
  lessonId: string;
}

/**
 * The lesson studio's Notes tab: the owner writes the lesson's notes, or
 * pastes a whole Notion page, then saves and publishes them for learners.
 * Loaded on its own (Tiptap is only in this chunk).
 */
export default function NotesEditor({
  courseId,
  lessonId,
  ...arrangement
}: NotesEditorProps) {
  const draft = useLessonNoteDraft(courseId, lessonId);
  // A new sitting after "Reload the notes": the editor starts again from
  // what is saved now.
  const [sitting, setSitting] = useState(0);

  // The page's Notes header stays above the notes while they load.
  const chrome =
    arrangement.layout === "page" ? arrangement.pageChrome : undefined;
  if (draft.isPending) {
    return (
      <NotesPageFrame chrome={chrome}>
        <div
          className="h-64 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)] motion-safe:animate-pulse"
          aria-hidden="true"
        />
      </NotesPageFrame>
    );
  }
  // Past loading, no data means the notes never opened. A refetch that
  // fails later keeps the notes it had: the editor stays, with what is
  // being written in it.
  const opened = draft.data;
  if (opened === undefined) {
    return (
      <NotesPageFrame chrome={chrome}>
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-(--border) p-4 text-sm text-(--muted)">
          <p role="alert">
            The notes could not be opened. {getApiError(draft.error).message}
          </p>
          <Button variant="quiet" onClick={() => void draft.refetch()}>
            Try again
          </Button>
        </div>
      </NotesPageFrame>
    );
  }
  return (
    <NotesEditorSession
      key={sitting}
      courseId={courseId}
      lessonId={lessonId}
      initial={opened}
      {...arrangement}
      onReload={() => {
        void draft.refetch().then(() => setSitting((value) => value + 1));
      }}
    />
  );
}
