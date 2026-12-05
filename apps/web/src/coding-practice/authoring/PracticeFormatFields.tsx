import { useId } from "react";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { LockKeyOpenIcon } from "@phosphor-icons/react/LockKeyOpen";
import { TimerIcon } from "@phosphor-icons/react/Timer";
import { codingTopicSchema } from "@veolms/contracts";
import type { CodingMode, CodingSolutionPolicy } from "@veolms/contracts";
import "../../components/lesson-editor/lesson-editor.css";
import { ChoiceButtons } from "../../components/lesson-editor/ChoiceButtons";
import { DescribedSelect } from "../../components/lesson-editor/DescribedSelect";
import {
  SettingGroup,
  SettingRow,
} from "../../components/lesson-editor/SettingRow";
import { Stepper } from "../../components/lesson-editor/Stepper";
import { TopicChips } from "../../components/lesson-editor/TopicChips";
import type { ExerciseForm } from "./useExerciseForm";

type Change = (patch: Partial<ExerciseForm>) => void;

const MAX_TOPICS = 8;
const MAX_TOPIC_CHARS = 40;

const parseTopics = (text: string) =>
  [
    ...new Set(
      text
        .split(",")
        .map((topic) => topic.trim())
        .filter(Boolean),
    ),
  ]
    .map((topic) => topic.slice(0, MAX_TOPIC_CHARS))
    .slice(0, MAX_TOPICS);

const SOLUTION_POLICIES: {
  value: CodingSolutionPolicy;
  label: string;
  description: string;
}[] = [
  {
    value: "after_failed_submits",
    label: "After a few failed submits, or a pass",
    description: "They open after the failed submits set below, or a pass.",
  },
  {
    value: "after_pass",
    label: "Only after they pass",
    description: "They open once the learner's code passes.",
  },
  {
    value: "always",
    label: "Any time",
    description: "Open from the start, before any try.",
  },
  {
    value: "never",
    label: "Never",
    description: "Learners never see them.",
  },
];

/**
 * A number of minutes in a field with a clock before it and "min" after.
 * Every value typed is kept between `min` and `max` (an empty or unreadable
 * one becomes `fallback`), as the plain number field did.
 */
export function MinutesField({
  id,
  value,
  min,
  max,
  fallback,
  onChange,
}: {
  id: string;
  value: number;
  min: number;
  max: number;
  fallback: number;
  onChange: (minutes: number) => void;
}) {
  return (
    <span className="le-field flex h-9.5 w-37.5 items-center gap-2 rounded-[10px] px-3">
      <ClockIcon
        size={15}
        aria-hidden="true"
        className="shrink-0 text-(--le-text-4)"
      />
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={value}
        onChange={(event) =>
          onChange(
            Math.min(
              max,
              Math.max(min, Number(event.target.value) || fallback),
            ),
          )
        }
        className="h-full min-w-0 flex-1 bg-transparent text-base! font-semibold text-(--text) tabular-nums outline-none sm:text-[0.8125rem]!"
      />
      <span aria-hidden="true" className="text-xs text-(--le-text-4)">
        min
      </span>
    </span>
  );
}

/** About this lab, Topics: the list filters, as chips. */
export function TopicsRow({
  form,
  change,
}: {
  form: ExerciseForm;
  change: Change;
}) {
  return (
    <SettingRow
      name="Topics"
      reason="Learners filter the lab list by these. Up to 8."
    >
      <TopicChips
        label="Topics"
        value={form.topics.join(", ")}
        onChange={(text) => change({ topics: parseTopics(text) })}
        max={MAX_TOPICS}
        maxLength={MAX_TOPIC_CHARS}
        validate={(topic) => {
          const parsed = codingTopicSchema.safeParse(topic);
          return parsed.success
            ? null
            : (parsed.error.issues[0]?.message ??
                "Letters, digits, spaces and . # + / -.");
        }}
      />
    </SettingRow>
  );
}

/**
 * The Settings tab's "How it runs" and "Editorial and answer" groups: free
 * practice or a timed machine coding round (with its time limit), and when
 * learners may open the editorial and answer.
 */
export function PracticeFormatFields({
  form,
  change,
}: {
  form: ExerciseForm;
  change: Change;
}) {
  const ids = useId();
  const machine = form.settings.mode === "machine_coding";
  return (
    <>
      <SettingGroup
        colour="amber"
        icon={TimerIcon}
        title="How it runs"
        purpose="Free practice, or a timed round."
      >
        <SettingRow
          name="Format"
          reason="Practice has no clock. A machine coding round is timed."
        >
          <ChoiceButtons<CodingMode>
            label="Format"
            value={form.settings.mode}
            onChange={(mode) =>
              change({
                settings: {
                  ...form.settings,
                  mode,
                  timeLimitMinutes:
                    mode === "machine_coding"
                      ? (form.settings.timeLimitMinutes ?? 45)
                      : null,
                },
              })
            }
            options={[
              { value: "practice", label: "Practice" },
              {
                value: "machine_coding",
                label: "Machine coding round (timed)",
              },
            ]}
          />
        </SettingRow>
        {machine ? (
          <SettingRow
            name="Time limit"
            reason="How long the round lasts, from 5 to 240 minutes."
            controlId={`${ids}-time-limit`}
          >
            <MinutesField
              id={`${ids}-time-limit`}
              value={form.settings.timeLimitMinutes ?? 45}
              min={5}
              max={240}
              fallback={45}
              onChange={(timeLimitMinutes) =>
                change({ settings: { ...form.settings, timeLimitMinutes } })
              }
            />
          </SettingRow>
        ) : null}
      </SettingGroup>
      <SettingGroup
        colour="indigo"
        icon={LockKeyOpenIcon}
        title="Editorial and answer"
        purpose="When learners may open them."
      >
        <SettingRow
          name="Learners can open them"
          reason="Pick the rule that unlocks both."
        >
          <div className="w-full">
            <DescribedSelect<CodingSolutionPolicy>
              value={form.solutionPolicy}
              onValueChange={(solutionPolicy) => change({ solutionPolicy })}
              options={SOLUTION_POLICIES}
              ariaLabel="Learners can open them"
            />
          </div>
        </SettingRow>
        {form.solutionPolicy === "after_failed_submits" ? (
          <SettingRow
            name="Failed submits first"
            reason="How many failed tries before they unlock."
          >
            <Stepper
              label="Failed submits first"
              value={form.solutionAfterFailedSubmits}
              min={1}
              max={50}
              onChange={(solutionAfterFailedSubmits) =>
                change({ solutionAfterFailedSubmits })
              }
            />
          </SettingRow>
        ) : null}
      </SettingGroup>
    </>
  );
}
