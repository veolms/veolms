import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { NotepadIcon as Notepad } from "@phosphor-icons/react/Notepad";
import type { LessonCardMenuAction } from "./LessonCardActionsMenu";
import { LESSON_CARD_ACTION_CLASS } from "./lessonCardAction";
import { OpenInEditorButton } from "./OpenInEditorButton";

// Each tint is opaque, as the card's other buttons: it reads the same on the
// active card's accent wash.
const NOTES_BUTTON_CLASS = `${LESSON_CARD_ACTION_CLASS} bg-[color-mix(in_srgb,#c9a000_28%,var(--canvas))] text-[#f5c518] hover:bg-[color-mix(in_srgb,#c9a000_42%,var(--canvas))] aria-pressed:bg-[#a88600] aria-pressed:text-white [[data-theme=light]_&]:text-amber-700 [[data-theme=light]_&]:aria-pressed:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)`;
const QUIZ_BUTTON_CLASS = `${LESSON_CARD_ACTION_CLASS} bg-[color-mix(in_srgb,#a050d0_30%,var(--canvas))] text-[#c183ea] hover:bg-[color-mix(in_srgb,#a050d0_44%,var(--canvas))] aria-pressed:bg-[#8e3db4] aria-pressed:text-white [[data-theme=light]_&]:text-purple-700 [[data-theme=light]_&]:aria-pressed:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)`;

/**
 * The open lesson's notes and quiz, as buttons of their own beside the More
 * button: the two a learner reaches for most. They are never in the More
 * menu, which holds everything else the lesson offers. `className` says
 * when they are put away (a locked lesson). "Open in VS Code" sits with
 * them and opens whichever of the two is showing, in the learner's editor.
 */
export function LessonCardQuickActions({
  notes,
  quiz,
  displayNumber,
  lessonTitle,
  className = "",
}: {
  notes: LessonCardMenuAction | null;
  quiz: LessonCardMenuAction | null;
  displayNumber: number | string;
  lessonTitle: string;
  className?: string;
}) {
  if (!notes && !quiz) return null;
  return (
    <span className={`flex items-center gap-1.5 ${className}`}>
      {notes ? (
        <button
          type="button"
          className={NOTES_BUTTON_CLASS}
          aria-label={`Notes for lecture ${displayNumber}: ${lessonTitle}`}
          aria-pressed={notes.active}
          title={notes.active ? "Notes are open" : "Notes"}
          onClick={notes.onOpen}
        >
          <Notepad size={18} weight="bold" aria-hidden="true" />
        </button>
      ) : null}
      {quiz ? (
        <button
          type="button"
          className={QUIZ_BUTTON_CLASS}
          aria-label={`Quiz for lecture ${displayNumber}: ${lessonTitle}`}
          aria-pressed={quiz.active}
          title={quiz.active ? "Quiz is open" : "Quiz"}
          onClick={quiz.onOpen}
        >
          <ListChecks size={18} weight="bold" aria-hidden="true" />
        </button>
      ) : null}
      <OpenInEditorButton
        kind={quiz?.active || !notes ? "quiz" : "notes"}
        lessonTitle={lessonTitle}
      />
    </span>
  );
}
