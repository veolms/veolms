import { QuizRichTextField } from "../QuizRichTextField";
import { textareaClass } from "../authoring/quizAuthoringModel";
import type { QuizAuthoring } from "../authoring/useQuizAuthoring";

/**
 * The fields inside "Quiz details": the description and the instructions
 * learners read before they start. `phone`: one column that never grows
 * past its card, with 16px text.
 */
export function QuizDetailsFields({
  authoring,
  phone = false,
}: {
  authoring: QuizAuthoring;
  phone?: boolean;
}) {
  return (
    <div
      inert={!authoring.editsDetails}
      className={`grid gap-3.5 max-sm:grid-cols-[minmax(0,1fr)] ${authoring.editsDetails ? "" : "opacity-60"}`}
    >
      <label
        className="block min-w-0"
        data-edit-path={
          authoring.saveMode === "page" && authoring.quizId
            ? `quiz:${authoring.quizId}.description`
            : undefined
        }
      >
        <span className="mb-1.5 block text-xs font-semibold text-(--text-secondary)">
          Description
        </span>
        <textarea
          value={authoring.description}
          onChange={(event) => {
            authoring.setDescription(event.target.value);
            if (authoring.quizId) {
              authoring.scheduleAutoSaveDetails(undefined, event.target.value);
            }
          }}
          onBlur={() => {
            if (authoring.quizId && authoring.saveMode !== "page")
              authoring.flushDetailsPersistence();
          }}
          rows={2}
          className={`${textareaClass} w-full min-w-0 resize-y ${phone ? "text-base!" : ""}`}
          placeholder="What this quiz checks, in one line"
        />
      </label>
      <div
        className="min-w-0"
        data-edit-path={
          authoring.saveMode === "page" && authoring.quizId
            ? `quiz:${authoring.quizId}.instructions`
            : undefined
        }
      >
        <span className="mb-1.5 block text-xs font-semibold text-(--text-secondary)">
          Instructions
        </span>
        <QuizRichTextField
          label="Quiz instructions"
          value={authoring.instructions}
          onChange={(val) => {
            authoring.setInstructions(val);
            if (authoring.quizId) {
              authoring.scheduleAutoSaveDetails(undefined, undefined, val);
            }
          }}
          documentId={`quiz-${authoring.quizId ?? "draft"}-instructions`}
          placeholder="How to take it, for example: choose one answer for each question"
          minHeight="min-h-20"
          touch={phone}
        />
      </div>
    </div>
  );
}
