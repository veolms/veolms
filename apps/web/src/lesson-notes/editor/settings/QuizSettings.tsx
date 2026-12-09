import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { entryFor, ordinalOf } from "../NoteLinkCards";
import { useNoteLinkContext } from "../NoteLinkContext";
import { noteLinkProblemReason } from "../noteLinkProblems";
import { SMALL_BUTTON_CLASS } from "./fields";
import {
  SettingsGroup,
  SettingsHint,
  type BlockSettingsProps,
} from "./SettingsGroup";

/** The quiz a Check yourself block shows: change it, or edit it here. */
export function QuizSettings({
  editor,
  target,
  onEditQuiz,
  onChangeQuiz,
}: BlockSettingsProps & {
  onEditQuiz: (quizId: string) => void;
  onChangeQuiz: () => void;
}) {
  const context = useNoteLinkContext();
  const quizId = String(target.node.attrs.quizId ?? "");
  const entry = entryFor(
    context?.links?.quizzes,
    (item) => item.quizId,
    quizId,
    ordinalOf(editor, () => target.pos, N.quiz),
  );
  // An unpublished quiz has no questions learners would get: no count.
  const count =
    entry?.problem === "unpublished" ? null : (entry?.questionCount ?? null);
  return (
    <SettingsGroup title="Check yourself">
      {entry ? (
        <div className="flex flex-col gap-0.5">
          <p className="text-sm font-semibold text-(--text)">
            {entry.title ?? "Quiz"}
          </p>
          <p className="text-xs text-(--text-secondary)">
            {count === null
              ? "Not published yet"
              : `${count} ${count === 1 ? "question" : "questions"}`}
          </p>
        </div>
      ) : (
        <SettingsHint>
          {context?.failed
            ? "This quiz could not be checked."
            : context?.loading
              ? "Loading quiz…"
              : "This quiz's title and questions aren't shown here."}
        </SettingsHint>
      )}
      {entry?.problem ? (
        <p className="rounded-lg bg-amber-500/12 px-2.5 py-1.5 text-xs text-(--text)">
          This quiz can&apos;t be shown: {noteLinkProblemReason(entry.problem)}.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={onChangeQuiz}
          className={SMALL_BUTTON_CLASS}
        >
          Change quiz
        </button>
        {entry?.canOpenInBuilder !== false ? (
          <button
            type="button"
            onClick={() => onEditQuiz(quizId)}
            className={SMALL_BUTTON_CLASS}
          >
            Edit quiz here
          </button>
        ) : null}
      </div>
    </SettingsGroup>
  );
}
