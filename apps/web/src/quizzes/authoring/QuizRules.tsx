import { ThemedSelect } from "../../ThemedSelect";
import { ThemedDateTimePicker } from "../../ThemedDateTimePicker";
import { inputClass, FEEDBACK_MODE_OPTIONS } from "./quizAuthoringModel";
import { type QuizAuthoring } from "./useQuizAuthoring";

/** Pass mark, attempts, time limit and Required (quiz.settings.update). */
export function QuizDeliveryRules({
  authoring,
  compact,
}: {
  authoring: QuizAuthoring;
  compact: boolean;
}) {
  return (
    <div
      inert={!authoring.editsSettings}
      className={`space-y-3 sm:space-y-4 ${authoring.editsSettings ? "" : "opacity-60"}`}
    >
      <div
        className={
          compact ? "grid gap-2.5" : "grid gap-2.5 sm:gap-3 sm:grid-cols-3"
        }
      >
        <label className="block">
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Pass percentage
          </span>
          <input
            type="number"
            min="0"
            max="100"
            value={authoring.passPercentage}
            onChange={(event) => {
              authoring.setPassPercentage(Number(event.target.value));
              authoring.scheduleAutoSaveAssignment();
            }}
            onBlur={authoring.flushAssignmentPersistence}
            className={`${inputClass} w-full !h-9.5 sm:!h-10`}
          />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Maximum attempts
          </span>
          <input
            type="number"
            min="1"
            max="100"
            value={authoring.maxAttempts}
            onChange={(event) => {
              authoring.setMaxAttempts(Number(event.target.value));
              authoring.scheduleAutoSaveAssignment();
            }}
            onBlur={authoring.flushAssignmentPersistence}
            className={`${inputClass} w-full !h-9.5 sm:!h-10`}
          />
        </label>
        <label className="block">
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Time limit (minutes)
          </span>
          <input
            type="number"
            min="0"
            max="1440"
            value={authoring.timeLimitMinutes}
            onChange={(event) => {
              authoring.setTimeLimitMinutes(Number(event.target.value));
              authoring.scheduleAutoSaveAssignment();
            }}
            onBlur={authoring.flushAssignmentPersistence}
            className={`${inputClass} w-full !h-9.5 sm:!h-10`}
          />
        </label>
      </div>

      <label className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-(--text) cursor-pointer">
        <input
          type="checkbox"
          checked={authoring.required}
          onChange={(event) => {
            authoring.setRequired(event.target.checked);
            authoring.scheduleAutoSaveAssignment();
          }}
          className="size-4 sm:size-4.5 accent-(--accent) cursor-pointer"
        />
        <span>Required course assessment to complete lesson</span>
      </label>
    </div>
  );
}

/** The assigned version, feedback, dates and shuffling. */
export function QuizMoreRules({
  authoring,
  compact,
}: {
  authoring: QuizAuthoring;
  compact: boolean;
}) {
  return (
    <div
      inert={!authoring.editsSettings}
      className={`space-y-3 sm:space-y-4 ${authoring.editsSettings ? "" : "opacity-60"}`}
    >
      {authoring.assignment && authoring.versionOptions.length > 0 ? (
        <div>
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Assigned published version
          </span>
          <ThemedSelect
            value={authoring.assignmentVersionId ?? ""}
            onValueChange={(val) => {
              authoring.setAssignmentVersionId(val);
              authoring.scheduleAutoSaveAssignment();
            }}
            options={authoring.versionOptions}
            ariaLabel="Assigned published version"
            triggerClassName="!h-9.5 sm:!h-10 !rounded-[9px] sm:!rounded-[10px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] !px-3 sm:!px-3.5 !text-xs sm:!text-sm !font-medium !text-(--text) focus:!border-(--accent)"
          />
        </div>
      ) : null}

      <div>
        <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
          Result feedback mode
        </span>
        <ThemedSelect
          value={authoring.feedbackMode}
          onValueChange={(val) => {
            authoring.setFeedbackMode(val as typeof authoring.feedbackMode);
            authoring.scheduleAutoSaveAssignment();
          }}
          options={FEEDBACK_MODE_OPTIONS}
          ariaLabel="Result feedback mode"
          triggerClassName="!h-9.5 sm:!h-10 !rounded-[9px] sm:!rounded-[10px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] !px-3 sm:!px-3.5 !text-xs sm:!text-sm !font-medium !text-(--text) focus:!border-(--accent)"
        />
      </div>

      <div
        className={
          compact ? "grid gap-2.5" : "grid gap-2.5 sm:gap-3 sm:grid-cols-2"
        }
      >
        <div>
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Available from{" "}
            <span className="text-(--muted) font-normal">(optional)</span>
          </span>
          <ThemedDateTimePicker
            value={authoring.availableFrom}
            onChange={(val) => {
              authoring.setAvailableFrom(val);
              authoring.scheduleAutoSaveAssignment();
            }}
            ariaLabel="Available from"
            placeholder="dd/mm/yyyy --:--"
          />
        </div>
        <div>
          <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
            Available until{" "}
            <span className="text-(--muted) font-normal">(optional)</span>
          </span>
          <ThemedDateTimePicker
            value={authoring.availableUntil}
            onChange={(val) => {
              authoring.setAvailableUntil(val);
              authoring.scheduleAutoSaveAssignment();
            }}
            ariaLabel="Available until"
            placeholder="dd/mm/yyyy --:--"
          />
        </div>
      </div>

      <div className="space-y-2">
        <label className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-(--text) cursor-pointer">
          <input
            type="checkbox"
            checked={authoring.shuffleQuestions}
            onChange={(event) => {
              authoring.setShuffleQuestions(event.target.checked);
              authoring.scheduleAutoSaveAssignment();
            }}
            className="size-4 sm:size-4.5 accent-(--accent) cursor-pointer"
          />
          <span>Shuffle questions for each student attempt</span>
        </label>

        <label className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-(--text) cursor-pointer">
          <input
            type="checkbox"
            checked={authoring.shuffleOptions}
            onChange={(event) => {
              authoring.setShuffleOptions(event.target.checked);
              authoring.scheduleAutoSaveAssignment();
            }}
            className="size-4 sm:size-4.5 accent-(--accent) cursor-pointer"
          />
          <span>Shuffle answer options for each student attempt</span>
        </label>
      </div>
    </div>
  );
}
