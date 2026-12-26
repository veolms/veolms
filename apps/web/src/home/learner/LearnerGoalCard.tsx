import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { ConfettiIcon as Confetti } from "@phosphor-icons/react/Confetti";
import { HandsClappingIcon as HandsClapping } from "@phosphor-icons/react/HandsClapping";
import { LightningIcon as Lightning } from "@phosphor-icons/react/Lightning";
import { TargetIcon as Target } from "@phosphor-icons/react/Target";
import type { LearningSummaryResponse } from "@veolms/contracts";
import { DEFAULT_DAILY_GOAL_MINUTES } from "@veolms/contracts/learning-goal-defaults";
import type { ReactNode } from "react";
import {
  describeGoalDay,
  timeLeftParts,
  timeOverGoalParts,
} from "./learnerGoalFormat";
import { GoalEditorForm, GoalSaveButton } from "./GoalEditorForm";
import {
  LearnerGoalCardSkeleton,
  goalCardClasses,
} from "./LearnerGoalCardSkeleton";
import { goalTextFromMinutes } from "./goalInput";
import { useGoalEditor } from "./useGoalEditor";

/**
 * One of the three figures along the card's foot. They stand in a line,
 * each after a dot, rather than in pills of their own.
 */
function GoalChip({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <p className="flex shrink-0 items-center gap-1.5 text-xs last:min-w-0 last:shrink leading-5 whitespace-nowrap text-(--text) not-first:before:mr-1 not-first:before:font-bold not-first:before:text-(--muted) not-first:before:content-['·'] min-[390px]:text-[0.8125rem]">
      {icon}
      <span className="truncate">{children}</span>
    </p>
  );
}

const chipIconClasses = "size-4 shrink-0";

/**
 * Today's learning against the daily goal, as a card in a phone's hero:
 * the minutes, a bar in the theme's accent, and three figures under it
 * (lessons finished today, the time left, the share done). It says the
 * same as the laptop's screen does on wider pages (see `LearnerGoalScreen`),
 * meeting and passing the goal included. The target in its corner opens
 * the goal for editing in place of its title and figures, and becomes the
 * tick that saves it (see `useGoalEditor`).
 */
export function LearnerGoalCard({
  summary,
  isLoading,
}: {
  summary: LearningSummaryResponse | undefined;
  isLoading: boolean;
}) {
  // An API that predates the default goal answers with none.
  const currentGoalMinutes =
    summary?.dailyGoalMinutes ?? DEFAULT_DAILY_GOAL_MINUTES;
  // The day keeps the goal it began with; a change since applies from the
  // learner's next local day.
  const goalMinutes = summary?.todayGoalMinutes ?? currentGoalMinutes;
  const editor = useGoalEditor(currentGoalMinutes);
  if (!summary) {
    return isLoading ? (
      <LearnerGoalCardSkeleton />
    ) : (
      <section aria-label="Today's goal" className={goalCardClasses}>
        <p className="text-[0.9375rem] font-medium">Today&apos;s goal</p>
        <p className="mt-1 text-sm text-(--muted)">Unavailable right now.</p>
      </section>
    );
  }

  const { today, percent, standing, barShare } = describeGoalDay(
    summary.todaySeconds,
    goalMinutes,
  );
  const beyond = standing === "beyond";
  // Not sent by an API that predates it; the figure is then left out.
  const lessons: number | undefined = summary.todayCompletions;
  const outcome = beyond
    ? timeOverGoalParts(summary.todaySeconds, goalMinutes)
    : standing === "under"
      ? timeLeftParts(summary.todaySeconds, goalMinutes)
      : { amount: "0", label: "min left" };

  return (
    <section
      aria-labelledby="learner-goal-card-title"
      className={goalCardClasses}
    >
      <div className="relative z-10">
        <div className="flex items-start justify-between gap-3">
          <div className={editor.editing ? "min-w-0 flex-1" : "min-w-0"}>
            {/* Still the card's name while the editor's line stands in its
                place. */}
            <h2
              id="learner-goal-card-title"
              hidden={editor.editing}
              className="flex items-center gap-2 text-[0.9375rem] leading-5 font-medium"
            >
              {standing === "under" ? "Today's goal" : null}
              {standing === "completed" ? (
                <>
                  Today&apos;s goal completed
                  <HandsClapping
                    weight="fill"
                    aria-hidden="true"
                    className="size-5 text-amber-400"
                  />
                </>
              ) : null}
              {beyond ? (
                <>
                  Awesome work today!
                  <Confetti
                    weight="fill"
                    aria-hidden="true"
                    className="size-5 text-amber-400"
                  />
                </>
              ) : null}
            </h2>
            {editor.editing ? (
              <GoalEditorForm editor={editor} variant="card" />
            ) : (
              // A goal in hours and minutes ("1h 10m / 1 hr 35 min") is set a
              // size smaller, with the room it gives up kept above it, and
              // goes under the time done on a card too narrow for both.
              <p
                className={`mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 leading-none whitespace-nowrap ${
                  today.long ? "pt-2" : ""
                }`}
              >
                <strong
                  className={`font-extrabold tracking-[-0.03em] ${
                    today.long ? "text-4xl" : "text-[2.75rem]"
                  }`}
                >
                  {today.done}
                </strong>
                <span
                  className={`font-semibold text-(--muted) ${
                    today.long ? "text-xl" : "text-2xl"
                  }`}
                >
                  / {today.goal}
                </span>
              </p>
            )}
            {!editor.editing && currentGoalMinutes !== goalMinutes ? (
              <p className="mt-2 text-xs text-(--muted)">
                Your new goal, {goalTextFromMinutes(currentGoalMinutes)}, starts
                tomorrow.
              </p>
            ) : null}
          </div>
          {/* The tick that saves the goal takes its place while the goal
              is edited. */}
          {editor.editing ? (
            <GoalSaveButton
              editor={editor}
              className="grid size-12 shrink-0 place-items-center rounded-2xl bg-(--accent) text-(--on-accent,white) hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
              iconClassName="size-6"
            />
          ) : (
            <button
              type="button"
              onClick={editor.open}
              aria-label="Edit your daily goal"
              title="Edit your daily goal"
              className="grid size-12 shrink-0 cursor-pointer place-items-center rounded-2xl bg-current/6 text-[color-mix(in_srgb,var(--accent)_70%,white)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,currentColor_12%,transparent)] transition-colors hover:bg-current/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) [:root[data-theme=light]_&]:text-(--accent-ink,var(--accent))"
            >
              <Target size={24} weight="bold" aria-hidden="true" />
            </button>
          )}
        </div>

        <div
          role="progressbar"
          aria-label="Today's goal"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(100, percent)}
          aria-valuetext={`${today.done} of ${today.goal}`}
          className={`mt-4 flex h-2.5 overflow-hidden rounded-full ${
            beyond ? "gap-0.5" : "bg-current/10"
          }`}
        >
          <span
            style={{ width: `${barShare}%` }}
            // Past the goal the two parts sit 2px apart (the track
            // is not drawn, so the card shows in the gap); a glow
            // would spill over it.
            className={`h-full shrink-0 rounded-l-full bg-[linear-gradient(90deg,color-mix(in_srgb,var(--accent)_55%,white),color-mix(in_srgb,var(--accent)_85%,white))] transition-[width] duration-700 ease-out motion-reduce:transition-none [:root[data-theme=light]_&]:bg-[linear-gradient(90deg,color-mix(in_srgb,var(--accent)_70%,white),var(--accent))] ${
              beyond
                ? ""
                : "rounded-r-full shadow-[0_0_14px_color-mix(in_srgb,var(--accent)_50%,transparent)]"
            }`}
          />
          {beyond ? (
            <span className="h-full min-w-0 flex-1 rounded-r-full bg-[linear-gradient(90deg,#4ade80,#86efac)]" />
          ) : null}
        </div>

        {/* Always on one line: a figure wrapped onto a line of its own would
            start that line with its dot. On the narrowest screens the last
            one gives up its end instead. */}
        <div className="mt-4 flex min-w-0 items-center gap-x-2 min-[390px]:gap-x-2.5">
          {typeof lessons === "number" ? (
            <GoalChip
              icon={
                <BookOpen
                  weight="fill"
                  aria-hidden="true"
                  // Blue beside the amber and green of the other two, deepened
                  // on light themes as they are (see lib/tone.ts).
                  className={`${chipIconClasses} text-[oklch(from_#5b82ff_min(l,var(--tone-max-l))_c_h)]`}
                />
              }
            >
              {lessons} {lessons === 1 ? "lesson" : "lessons"}
            </GoalChip>
          ) : null}
          <GoalChip
            icon={
              beyond ? (
                <Lightning
                  weight="fill"
                  aria-hidden="true"
                  className={`${chipIconClasses} text-amber-400`}
                />
              ) : (
                <Clock
                  weight="fill"
                  aria-hidden="true"
                  className={`${chipIconClasses} text-amber-400`}
                />
              )
            }
          >
            {outcome.amount} {outcome.label}
          </GoalChip>
          <GoalChip
            icon={
              <CheckCircle
                weight="fill"
                aria-hidden="true"
                className={`${chipIconClasses} text-emerald-500`}
              />
            }
          >
            {beyond ? percent : Math.min(100, percent)}%{" "}
            {beyond ? "of goal" : "complete"}
          </GoalChip>
        </div>
      </div>
    </section>
  );
}

/**
 * The goal card before the learner's summary has arrived, the card's own
 * height so nothing under it moves when it does.
 */
