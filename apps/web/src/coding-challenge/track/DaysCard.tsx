import type { ChallengeMeResponse } from "@veolms/contracts";
import { ElevatedCard } from "../../components/ElevatedCard";
import { ProgressRing } from "../../components/ProgressRing";
import { formatDay } from "../../progress/progressDates";
import { shownPhases } from "../shared/challenge";
import { DayCircle } from "../shared/DayCircle";

const SHAPES = {
  learn: "round",
  review: "square",
  mock: "dashed",
  final: "dashed",
} as const;

const KIND_WORDS = {
  learn: "",
  review: ", review day",
  mock: ", mock test",
  final: ", final test",
} as const;

export function DaysCard({ me }: { me: ChallengeMeResponse }) {
  const phases = shownPhases(me);
  const goal = Math.round(me.goalSeconds / 60);
  const today = me.week.days.find((day) => day.date === me.today);
  const seconds = today?.learnedSeconds ?? 0;
  // Only what the circles below show belongs in the legend.
  const kinds = new Set(
    me.dayPlan
      .filter((day) => phases.some((phase) => phase.key === day.phaseKey))
      .map((day) => day.kind),
  );
  return (
    <ElevatedCard
      padded
      aria-labelledby="challenge-days"
      className="grid gap-4"
    >
      <h2 id="challenge-days" className="text-base font-bold text-(--text)">
        Your {me.days} days
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <p className="text-sm text-(--text-secondary)">
          {me.dayNumber > 0 ? (
            <>
              <b className="text-2xl font-bold text-(--text)">
                Day {me.dayNumber}
              </b>{" "}
              of {me.days}
            </>
          ) : me.startsOn ? (
            `Starts ${formatDay(me.startsOn)}`
          ) : (
            "Not started yet"
          )}
        </p>
        <div className="flex items-center gap-2.5">
          <ProgressRing
            share={seconds / me.goalSeconds}
            stroke={4}
            arcClassName={
              today?.goalMet ? "stroke-(--code-pass)" : "stroke-(--code-warn)"
            }
            className="size-9"
          />
          <p className="grid text-sm leading-tight">
            <b className="text-(--text) tabular-nums">
              {Math.floor(seconds / 60)} of {goal} min
            </b>
            <span className="text-(--muted)">
              {today?.goalMet ? "Goal met today" : "Today's goal"}
            </span>
          </p>
        </div>
      </div>
      {phases.map((phase) => (
        <div key={phase.key} className="grid gap-2">
          {phases.length > 1 ? (
            <h3 className="text-sm font-bold text-(--text-secondary)">
              Days {phase.fromDay} to {phase.toDay}
            </h3>
          ) : null}
          <ol className="m-0 grid max-w-72 list-none grid-cols-7 justify-items-center gap-y-2.5 p-0">
            {me.dayPlan
              .filter((day) => day.phaseKey === phase.key)
              .map((day) => {
                const now = day.day === me.dayNumber;
                return (
                  <li key={day.day} aria-current={now ? "date" : undefined}>
                    <DayCircle
                      met={day.goalMet}
                      today={now}
                      share={now ? day.learnedSeconds / me.goalSeconds : 0}
                      shape={SHAPES[day.kind]}
                    >
                      <span aria-hidden="true">{day.day}</span>
                    </DayCircle>
                    <span className="sr-only">
                      Day {day.day}
                      {KIND_WORDS[day.kind]}
                      {day.goalMet ? ", goal met" : ""}
                      {day.done ? ", all problems passed" : ""}
                    </span>
                  </li>
                );
              })}
          </ol>
        </div>
      ))}
      <p className="text-sm text-(--text-secondary)">
        Green days met the {goal}-minute goal.
        {kinds.has("review") ? " Square days are review days." : ""}
        {kinds.has("mock") || kinds.has("final")
          ? " Dashed days are tests."
          : ""}
      </p>
    </ElevatedCard>
  );
}
