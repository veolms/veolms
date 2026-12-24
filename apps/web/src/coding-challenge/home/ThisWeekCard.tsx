import type { ChallengeMeResponse } from "@veolms/contracts";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { FireIcon as Fire } from "@phosphor-icons/react/Fire";
import { ElevatedCard } from "../../components/ElevatedCard";
import { HAIRLINE } from "../../coding-practice/shared/ui";
import { formatDay, formatWeekday } from "../../progress/progressDates";
import { DayCircle } from "../shared/DayCircle";

export function ThisWeekCard({ me }: { me: ChallengeMeResponse }) {
  const { days, streak } = me.week;
  return (
    <ElevatedCard
      padded
      aria-labelledby="challenge-week"
      className="grid gap-4"
    >
      <h2 id="challenge-week" className="text-base font-bold text-(--text)">
        This week
      </h2>
      <ol className="m-0 grid list-none grid-cols-7 gap-1 p-0">
        {days.map((day) => {
          const today = day.date === me.today;
          return (
            <li
              key={day.date}
              aria-current={today ? "date" : undefined}
              className={`grid justify-items-center gap-2 text-sm font-bold ${today ? "text-(--text)" : "text-(--muted)"}`}
            >
              <DayCircle
                met={day.goalMet}
                today={today}
                share={day.learnedSeconds / me.goalSeconds}
              >
                {day.goalMet ? (
                  <Check size={16} weight="bold" aria-hidden="true" />
                ) : null}
              </DayCircle>
              <span aria-hidden="true">{formatWeekday(day.date)[0]}</span>
              <span className="sr-only">
                {formatDay(day.date)}
                {day.goalMet
                  ? ": goal met"
                  : day.learnedSeconds > 0
                    ? `: ${Math.floor(day.learnedSeconds / 60)} of ${Math.round(me.goalSeconds / 60)} minutes`
                    : ""}
              </span>
            </li>
          );
        })}
      </ol>
      <p
        className={`flex items-center gap-1.5 border-t pt-3.5 text-base font-bold text-(--text) ${HAIRLINE}`}
      >
        <Fire
          size={18}
          weight="fill"
          aria-hidden="true"
          className="text-orange-500"
        />
        {streak}-day streak
      </p>
    </ElevatedCard>
  );
}
