import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { GaugeIcon as Gauge } from "@phosphor-icons/react/Gauge";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import type { AssignmentAnalytics } from "../../services/quizzes";

import { panelCardClasses, panelLineClasses, Pairs } from "./PanelParts";
import { passRate, percent, QUIZ_RESULT, ResultIcon } from "./quizLook";

const BAR = {
  passed: "bg-emerald-500",
  failed: "bg-rose-400",
  in_progress: "bg-amber-400",
  being_checked: "bg-blue-400",
  not_attempted: "bg-[color-mix(in_srgb,var(--text)_28%,transparent)]",
} as const;

/** One lesson's results: three numbers, the bar of outcomes, best and worst. */
export function QuizAnalytics({ data }: { data: AssignmentAnalytics }) {
  const counts = {
    passed: data.passed,
    failed: data.failed,
    in_progress: data.attempted - data.passed - data.failed - data.beingChecked,
    being_checked: data.beingChecked,
    not_attempted: data.notAttempted,
  };
  // Four lines always; a fifth only while something waits for its score.
  const keys = (Object.keys(counts) as (keyof typeof counts)[]).filter(
    (key) => key !== "being_checked" || counts[key] > 0,
  );
  const rate = passRate(data);
  // Scores from earlier attempts stay while a retake is open. An older
  // server does not say how many there are.
  const scored = data.scoredAttempts ?? (rate === null ? 0 : 1);
  const top = [
    [
      Users,
      "text-teal-400",
      "Attempted",
      <>
        {data.attempted}
        <em className="text-[0.8125rem] font-medium text-(--muted) not-italic">
          {" "}
          of {data.assignedStudents}
        </em>
      </>,
    ],
    [
      Gauge,
      "text-blue-400",
      "Average",
      scored ? percent(data.averageScore) : "None",
    ],
    [
      CheckCircle,
      "text-green-400",
      "Pass rate",
      rate === null ? "None" : percent(rate),
    ],
  ] as const;
  return (
    <>
      <div className="flex justify-between gap-2 py-1">
        {top.map(([BoxIcon, tone, label, value]) => (
          <div
            key={label}
            className="grid grid-cols-[auto_auto] items-center gap-x-2.5 max-[350px]:gap-x-1.5"
          >
            <span
              aria-hidden="true"
              className={`row-span-2 grid size-8.5 place-items-center rounded-full bg-(--surface-strong) max-[350px]:size-7 ${tone}`}
            >
              <BoxIcon size={18} weight="fill" />
            </span>
            <b className="text-lg/6 font-bold whitespace-nowrap text-(--text) max-[350px]:text-base">
              {value}
            </b>
            <span className="text-[0.78125rem] whitespace-nowrap text-(--muted)">
              {label}
            </span>
          </div>
        ))}
      </div>
      <div className={panelCardClasses}>
        <div
          role="img"
          aria-label={keys
            .map((key) => `${QUIZ_RESULT[key].label} ${counts[key]}`)
            .join(", ")}
          className="mx-4 mt-4.5 flex h-2.5 gap-1"
        >
          {keys
            .filter((key) => counts[key] > 0)
            .map((key) => (
              <span
                key={key}
                className={`min-w-1.5 rounded ${BAR[key]}`}
                style={{ flex: counts[key] }}
              />
            ))}
        </div>
        <ul className="m-0 grid list-none grid-cols-2 gap-x-7 gap-y-3 px-4 pt-4 pb-4.5 text-sm text-(--text-secondary) max-[350px]:gap-x-3.5 max-[350px]:px-3">
          {keys.map((key) => (
            <li key={key} className="flex items-center gap-2 whitespace-nowrap">
              <ResultIcon result={key} />
              {QUIZ_RESULT[key].label}
              <b className="ml-auto font-semibold text-(--text)">
                {counts[key]}
              </b>
            </li>
          ))}
        </ul>
        {scored ? (
          <div className={panelLineClasses}>
            <Pairs
              items={[
                ["Highest", percent(data.highestScore)],
                ["Lowest", percent(data.lowestScore)],
              ]}
            />
          </div>
        ) : null}
      </div>
    </>
  );
}
