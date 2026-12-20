import { useId, type ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { ChatCenteredDotsIcon as ChatCenteredDots } from "@phosphor-icons/react/ChatCenteredDots";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { NotepadIcon as Notepad } from "@phosphor-icons/react/Notepad";
import { QuestionIcon as Question } from "@phosphor-icons/react/Question";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { DescribedSelect } from "../../components/lesson-editor/DescribedSelect";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { Notice } from "../../components/lesson-editor/Notice";
import {
  LESSON_EDITOR_HAIRLINE,
  type TileColour,
} from "../../components/lesson-editor/partIdentity";
import { SettingsToggle } from "../../settings/SettingsControls";
import {
  CourseEditSection,
  SWITCH_PHONE_TOUCH,
} from "../course-edit/CourseEditSection";
import {
  accessEndDate,
  DURATION_UNIT_OPTIONS,
  dayCount,
  fixedAccessDays,
  formatLongDate,
} from "../course-edit/accessLength";
import {
  type AccessRulesControlKey,
  FieldSaveFailedMark,
} from "./statusIndicators";
import type {
  AccessDurationMode,
  DurationUnit,
  AccessRulesFormState,
} from "./accessRulesState";

/** What the course's price means for who opens its lessons. */
export type CourseSaleNote = "free" | "linked-only" | null;

export interface AccessRulesStepPanelProps {
  getAccessControlDisplayStatus: (
    controlKey: AccessRulesControlKey,
  ) => "saving" | "saved" | "failed" | null;
  isAccessRulesSaving: boolean;
  savingAccessControls: Set<string>;
  accessRules: AccessRulesFormState;
  /** A blue note under "Everyone" when the course is free or linked-only. */
  saleNote: CourseSaleNote;
  handleDurationModeChange: (mode: AccessDurationMode) => Promise<void>;
  handleFixedDurationValueChange: (val: number) => void;
  flushFixedDurationPersistence: () => Promise<void>;
  handleFixedDurationUnitChange: (unit: DurationUnit) => void;
  handleToggleQA: () => Promise<void>;
  handleToggleComments: () => Promise<void>;
  handleToggleNotes: () => Promise<void>;
  /** Sections plugins added to this step (PluginCourseEditorSections). */
  children?: ReactNode;
  /** An access-length change waiting for "Save access" (published course). */
  stagedBar?: ReactNode;
}

const SALE_NOTES = {
  free: {
    title: "This course is free",
    body: "Every signed-in learner can open every lesson. Set a price in Pricing to change that.",
  },
  "linked-only": {
    title: "This course is not for sale on its own",
    body: "Learners get it only through a course that links it. That is set in Pricing.",
  },
} as const;

/**
 * The Access Rules part (spec §9): who can open the course (a fact),
 * how long access lasts, and what learners can do inside a lesson. Plugin
 * sections follow, bare, as they bring their own cards.
 */
export function AccessRulesStepPanel({
  getAccessControlDisplayStatus,
  isAccessRulesSaving,
  savingAccessControls,
  accessRules,
  saleNote,
  handleDurationModeChange,
  handleFixedDurationValueChange,
  flushFixedDurationPersistence,
  handleFixedDurationUnitChange,
  handleToggleQA,
  handleToggleComments,
  handleToggleNotes,
  children,
  stagedBar,
}: AccessRulesStepPanelProps) {
  const lengthBusy =
    isAccessRulesSaving || savingAccessControls.has("durationMode");
  const note = saleNote ? SALE_NOTES[saleNote] : null;
  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <CourseEditSection
        colour="amber"
        icon={UsersThree}
        title="Who can open the course"
        purpose="Who is allowed to buy or join this course"
      >
        <div className="le-field flex items-center gap-3 rounded-xl px-3.5 py-3 hover:border-(--le-field-line)">
          <span
            aria-hidden="true"
            className="inline-grid size-5 shrink-0 place-items-center rounded-md bg-(--status-live) text-(--part-glyph)"
          >
            <Check size={12} weight="bold" />
          </span>
          <div className="min-w-0">
            <p className="m-0 text-[calc(0.875rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)">
              Everyone
            </p>
            <p className="m-0 mt-0.5 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
              Anyone on the academy can buy or join this course.
            </p>
          </div>
        </div>
        {note ? <Notice title={note.title}>{note.body}</Notice> : null}
      </CourseEditSection>

      <CourseEditSection
        colour="sky"
        icon={Clock}
        title="How long access lasts"
        purpose="Counted from the day a learner joins"
        trailing={
          <FieldSaveFailedMark
            status={getAccessControlDisplayStatus("durationMode")}
            testId="access-rules-status-durationMode"
          />
        }
      >
        {stagedBar}
        <div
          role="radiogroup"
          aria-label="How long access lasts"
          className="grid gap-3 sm:grid-cols-2"
        >
          <LengthChoice
            name="course-access-length"
            checked={accessRules.durationMode === "lifetime"}
            disabled={lengthBusy}
            title="Lifetime access"
            line="Learners keep the course forever."
            onChoose={() => void handleDurationModeChange("lifetime")}
          />
          <LengthChoice
            name="course-access-length"
            checked={accessRules.durationMode === "fixed"}
            disabled={lengthBusy}
            title="Fixed time"
            line="Access ends a set time after the learner joins."
            onChoose={() => void handleDurationModeChange("fixed")}
          />
        </div>
        {accessRules.durationMode === "fixed" ? (
          <FixedLength
            accessRules={accessRules}
            disabled={lengthBusy}
            unitDisabled={
              lengthBusy || savingAccessControls.has("fixedDuration")
            }
            status={
              <FieldSaveFailedMark
                status={getAccessControlDisplayStatus("fixedDuration")}
                testId="access-rules-status-fixedDuration"
              />
            }
            onValueChange={handleFixedDurationValueChange}
            onValueBlur={() => void flushFixedDurationPersistence()}
            onUnitChange={handleFixedDurationUnitChange}
          />
        ) : null}
      </CourseEditSection>

      <CourseEditSection
        colour="violet"
        icon={ChatsCircle}
        title="What learners can do"
        purpose="Ways to take part inside a lesson"
        bodyClassName="flex flex-col px-4.5 py-1"
      >
        <TakingPartRow
          icon={Question}
          colour="violet"
          name="Q&A"
          line="Allow learners to ask questions about lessons."
          status={
            <FieldSaveFailedMark
              status={getAccessControlDisplayStatus("enableQA")}
              testId="access-rules-status-enableQA"
            />
          }
        >
          <SettingsToggle
            checked={accessRules.enableQA}
            disabled={
              isAccessRulesSaving || savingAccessControls.has("enableQA")
            }
            onChange={handleToggleQA}
            label="Toggle Q&A"
            className={SWITCH_PHONE_TOUCH}
          />
        </TakingPartRow>
        <TakingPartRow
          icon={ChatCenteredDots}
          colour="sky"
          name="Comments"
          line="Allow learners to comment on course content."
          status={
            <FieldSaveFailedMark
              status={getAccessControlDisplayStatus("enableComments")}
              testId="access-rules-status-enableComments"
            />
          }
        >
          <SettingsToggle
            checked={accessRules.enableComments}
            disabled={
              isAccessRulesSaving || savingAccessControls.has("enableComments")
            }
            onChange={handleToggleComments}
            label="Toggle Comments"
            className={SWITCH_PHONE_TOUCH}
          />
        </TakingPartRow>
        <TakingPartRow
          icon={Notepad}
          colour="orange"
          name="Notes"
          line="Allow learners to take notes while learning."
          status={
            <FieldSaveFailedMark
              status={getAccessControlDisplayStatus("enableNotes")}
              testId="access-rules-status-enableNotes"
            />
          }
        >
          <SettingsToggle
            checked={accessRules.enableNotes}
            disabled={
              isAccessRulesSaving || savingAccessControls.has("enableNotes")
            }
            onChange={handleToggleNotes}
            label="Toggle Notes"
            className={SWITCH_PHONE_TOUCH}
          />
        </TakingPartRow>
      </CourseEditSection>
      {children}
    </div>
  );
}

/** One of the two access lengths: a radio with its name and line. */
function LengthChoice({
  name,
  checked,
  disabled,
  title,
  line,
  onChoose,
}: {
  name: string;
  checked: boolean;
  disabled: boolean;
  title: string;
  line: string;
  onChoose: () => void;
}) {
  return (
    <label
      className={`flex min-h-11 items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors duration-150 motion-reduce:transition-none ${
        checked
          ? "border-(--accent) bg-(--selected)"
          : "border-(--le-field-line) bg-(--le-field) hover:border-(--le-field-line-hover)"
      } ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChoose}
        className="mt-0.5 size-4.5 shrink-0 cursor-pointer accent-(--accent) disabled:cursor-not-allowed"
      />
      <span className="min-w-0">
        <span className="block text-[calc(0.875rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)">
          {title}
        </span>
        <span className="mt-0.5 block text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
          {line}
        </span>
      </span>
    </label>
  );
}

/**
 * "How long" and its unit, and under them the total in days with the day
 * a learner who joins today loses access. The unit is a typing aid: days
 * are what is saved, and a reload shows the length in days.
 */
function FixedLength({
  accessRules,
  disabled,
  unitDisabled,
  status,
  onValueChange,
  onValueBlur,
  onUnitChange,
}: {
  accessRules: AccessRulesFormState;
  disabled: boolean;
  unitDisabled: boolean;
  status: ReactNode;
  onValueChange: (value: number) => void;
  onValueBlur: () => void;
  onUnitChange: (unit: DurationUnit) => void;
}) {
  const inputId = useId();
  const totalId = useId();
  const days = fixedAccessDays(accessRules);
  return (
    <div className="flex flex-col gap-2">
      <span className="flex items-center gap-2">
        <label
          htmlFor={inputId}
          className="text-[calc(0.84375rem*var(--le-scale,1))] font-semibold text-(--text)"
        >
          How long
        </label>
        {status}
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <input
          id={inputId}
          type="number"
          min={1}
          disabled={disabled}
          value={accessRules.fixedDurationValue}
          aria-describedby={days ? totalId : undefined}
          onChange={(event) => onValueChange(parseInt(event.target.value, 10))}
          onBlur={onValueBlur}
          className="le-field h-10 w-28 rounded-[10px] px-3.5 text-[calc(0.875rem*var(--le-scale,1))] font-semibold text-(--text) outline-none disabled:cursor-not-allowed disabled:opacity-60 max-sm:h-11"
        />
        <div className="w-44 max-sm:flex-1">
          <DescribedSelect<DurationUnit>
            ariaLabel="Unit"
            triggerRole="combobox"
            value={accessRules.fixedDurationUnit}
            onValueChange={onUnitChange}
            options={DURATION_UNIT_OPTIONS}
            disabled={unitDisabled}
          />
        </div>
      </div>
      {days ? (
        <p
          id={totalId}
          className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-2)"
        >
          = {dayCount(days)}. A learner who joins today has access until{" "}
          {formatLongDate(accessEndDate(days, new Date()))}.
        </p>
      ) : null}
    </div>
  );
}

/**
 * One way to take part: its icon, name and line, and its switch. The icon
 * and colour are the ones the lesson's discussion gives that kind of post
 * (CommentCard.tsx): Q&A a violet question mark, comments a sky speech
 * bubble, notes an amber notepad.
 */
function TakingPartRow({
  icon,
  colour,
  name,
  line,
  status,
  children,
}: {
  icon: Icon;
  colour: TileColour;
  name: string;
  line: string;
  status: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex items-center gap-3 border-t py-3.5 first:border-t-0 ${LESSON_EDITOR_HAIRLINE}`}
    >
      <IconTile colour={colour} icon={icon} size="sm" />
      <div className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="text-[calc(0.875rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)">
            {name}
          </span>
          {status}
        </span>
        <p className="m-0 mt-0.5 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
          {line}
        </p>
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}
