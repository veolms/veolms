import type { ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CalendarCheckIcon as CalendarCheck } from "@phosphor-icons/react/CalendarCheck";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { ShuffleIcon as Shuffle } from "@phosphor-icons/react/Shuffle";
import { DescribedSelect } from "../../components/lesson-editor/DescribedSelect";
import { IconTile } from "../../components/lesson-editor/IconTile";
import type { TileColour } from "../../components/lesson-editor/partIdentity";
import { SettingsToggle } from "../../settings/SettingsControls";
import { ThemedDateTimePicker } from "../../ThemedDateTimePicker";
import {
  AdditionalSettings,
  additionalSettingsSummary,
} from "../part/AdditionalSettings";
import { inputClass, FEEDBACK_MODE_OPTIONS } from "./quizAuthoringModel";
import { type QuizAuthoring } from "./useQuizAuthoring";

/** Pass mark, attempts, time limit and Required (quiz.settings.update). */
export function QuizDeliveryRules({
  authoring,
  compact,
  withoutRequired = false,
}: {
  authoring: QuizAuthoring;
  compact: boolean;
  /** The part look draws Required itself, as a switch card above these. */
  withoutRequired?: boolean;
}) {
  return (
    <div
      inert={!authoring.editsSettings}
      className={`space-y-3 sm:space-y-4 ${authoring.editsSettings ? "" : "opacity-60"}`}
    >
      <div
        className={
          compact
            ? "grid gap-2.5"
            : "grid gap-2.5 sm:gap-3 sm:grid-cols-3 @max-2xl/quiz-panel:grid-cols-1"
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
            onBlur={
              authoring.saveMode === "page"
                ? undefined
                : authoring.flushAssignmentPersistence
            }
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
            onBlur={
              authoring.saveMode === "page"
                ? undefined
                : authoring.flushAssignmentPersistence
            }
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
            onBlur={
              authoring.saveMode === "page"
                ? undefined
                : authoring.flushAssignmentPersistence
            }
            className={`${inputClass} w-full !h-9.5 sm:!h-10`}
          />
        </label>
      </div>

      {withoutRequired ? null : (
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
      )}
    </div>
  );
}

/** "Required course assessment to complete lesson", a switch card. */
export function QuizRequiredCard({ authoring }: { authoring: QuizAuthoring }) {
  return (
    <div
      inert={!authoring.editsSettings}
      className={`flex min-h-12 items-center gap-3 rounded-[10px] bg-(--le-card) px-3 py-2 ${
        authoring.editsSettings ? "" : "opacity-60"
      }`}
    >
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-[0.8125rem] font-semibold text-(--text)">
          Required course assessment to complete lesson
        </span>
        <span className="text-xs text-(--le-text-3)">
          Learners must pass it to finish the lesson.
        </span>
      </span>
      <SettingsToggle
        checked={authoring.required}
        onChange={(value) => {
          authoring.setRequired(value);
          authoring.scheduleAutoSaveAssignment();
        }}
        label="Required course assessment to complete lesson"
      />
    </div>
  );
}

/** One 44px row of the "Additional settings" list: tile, one-line label, control. */
function SettingRow({
  colour,
  icon,
  label,
  children,
}: {
  colour: TileColour;
  icon: Icon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-center gap-2.5 py-1">
      <IconTile colour={colour} icon={icon} size="sm" />
      <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-(--le-text-2)">
        {label}
      </span>
      <div className="w-40 shrink-0">{children}</div>
    </div>
  );
}

/**
 * The part look's "Additional settings": the closed list that holds the
 * version, Show answers, the dates and both shuffles. The classic look keeps
 * `QuizMoreRules`.
 */
export function QuizAdditionalSettings({
  authoring,
}: {
  authoring: QuizAuthoring;
}) {
  const save = authoring.scheduleAutoSaveAssignment;
  const hasVersions =
    Boolean(authoring.assignment) && authoring.versionOptions.length > 0;
  const versionLabel =
    authoring.versionOptions.find(
      (option) => option.value === authoring.assignmentVersionId,
    )?.label ?? "";
  const feedbackLabel =
    FEEDBACK_MODE_OPTIONS.find(
      (option) => option.value === authoring.feedbackMode,
    )?.label ?? "";
  return (
    <div>
      <AdditionalSettings
        summary={additionalSettingsSummary({
          versionLabel: hasVersions ? versionLabel : "",
          feedbackLabel,
          availableFrom: authoring.availableFrom || null,
          availableUntil: authoring.availableUntil || null,
          shuffleQuestions: authoring.shuffleQuestions,
          shuffleOptions: authoring.shuffleOptions,
        })}
      >
        <div
          inert={!authoring.editsSettings}
          className={`grid divide-y divide-(--le-card-line) px-1 ${
            authoring.editsSettings ? "" : "opacity-60"
          }`}
        >
          {hasVersions ? (
            <SettingRow
              colour="green"
              icon={CheckCircle}
              label="Published version"
            >
              <DescribedSelect
                value={authoring.assignmentVersionId ?? ""}
                onValueChange={(val) => {
                  authoring.setAssignmentVersionId(val);
                  save();
                }}
                options={authoring.versionOptions}
                ariaLabel="Published version"
                onPanel
              />
            </SettingRow>
          ) : null}
          <SettingRow colour="sky" icon={Eye} label="Show answers">
            <DescribedSelect
              value={authoring.feedbackMode}
              onValueChange={(val) => {
                authoring.setFeedbackMode(val);
                save();
              }}
              options={FEEDBACK_MODE_OPTIONS}
              ariaLabel="Show answers"
              onPanel
            />
          </SettingRow>
          <SettingRow colour="teal" icon={CalendarBlank} label="Available from">
            <ThemedDateTimePicker
              value={authoring.availableFrom}
              onChange={(val) => {
                authoring.setAvailableFrom(val);
                save();
              }}
              ariaLabel="Available from"
              placeholder="Any time"
            />
          </SettingRow>
          <SettingRow
            colour="teal"
            icon={CalendarCheck}
            label="Available until"
          >
            <ThemedDateTimePicker
              value={authoring.availableUntil}
              onChange={(val) => {
                authoring.setAvailableUntil(val);
                save();
              }}
              ariaLabel="Available until"
              placeholder="No end"
            />
          </SettingRow>
          <SettingRow colour="amber" icon={Shuffle} label="Shuffle questions">
            <div className="flex justify-end">
              <SettingsToggle
                checked={authoring.shuffleQuestions}
                onChange={(value) => {
                  authoring.setShuffleQuestions(value);
                  save();
                }}
                label="Shuffle questions"
              />
            </div>
          </SettingRow>
          <SettingRow
            colour="amber"
            icon={Shuffle}
            label="Shuffle answer options"
          >
            <div className="flex justify-end">
              <SettingsToggle
                checked={authoring.shuffleOptions}
                onChange={(value) => {
                  authoring.setShuffleOptions(value);
                  save();
                }}
                label="Shuffle answer options"
              />
            </div>
          </SettingRow>
        </div>
      </AdditionalSettings>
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
            Published version
          </span>
          <DescribedSelect
            value={authoring.assignmentVersionId ?? ""}
            onValueChange={(val) => {
              authoring.setAssignmentVersionId(val);
              authoring.scheduleAutoSaveAssignment();
            }}
            options={authoring.versionOptions}
            ariaLabel="Published version"
          />
        </div>
      ) : null}

      <div>
        <span className="block text-xs font-semibold text-(--text-secondary) mb-1.5">
          Show answers
        </span>
        <DescribedSelect
          value={authoring.feedbackMode}
          onValueChange={(val) => {
            authoring.setFeedbackMode(val);
            authoring.scheduleAutoSaveAssignment();
          }}
          options={FEEDBACK_MODE_OPTIONS}
          ariaLabel="Show answers"
        />
      </div>

      <div
        className={
          compact
            ? "grid gap-2.5"
            : "grid gap-2.5 sm:gap-3 sm:grid-cols-2 @max-2xl/quiz-panel:grid-cols-1"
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
            placeholder="Any time"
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
            placeholder="No end"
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
