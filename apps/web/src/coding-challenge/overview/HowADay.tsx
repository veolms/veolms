import type { ChallengeOverviewResponse } from "@veolms/contracts";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { FireIcon as Fire } from "@phosphor-icons/react/Fire";
import { HAIRLINE } from "../../coding-practice/shared/ui";
import { FOUND_TONES } from "../shared/tones";
import { OverviewRow } from "./OverviewRow";

export function HowADay({
  steps,
}: {
  steps: ChallengeOverviewResponse["howADay"];
}) {
  const minutes = steps.reduce((sum, step) => sum + step.minutes, 0);
  return (
    <OverviewRow title="How a day works" caption={`About ${minutes} minutes`}>
      <ol className="m-0 grid list-none gap-5 p-0">
        {steps.map((step, index) => (
          <li
            key={step.title}
            className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5"
          >
            <span className="font-bold text-(--muted) tabular-nums">
              {index + 1}
            </span>
            <b className="text-[1.0625rem] font-bold text-(--text)">
              {step.title}
            </b>
            <span className="text-sm font-semibold whitespace-nowrap text-(--muted) tabular-nums">
              {step.minutes} min
            </span>
            <p className="col-start-2 col-end-4">{step.body}</p>
          </li>
        ))}
      </ol>
      <ul
        className={`m-0 grid list-none gap-3 border-t px-0 pt-4.5 pb-0 ${HAIRLINE}`}
      >
        <li className="grid grid-cols-[1.875rem_minmax(0,1fr)] items-center gap-3.5">
          <span
            className={`grid size-7.5 place-items-center rounded-full bg-(--found) text-(--on-found) ${FOUND_TONES}`}
          >
            <Check size={16} weight="bold" aria-hidden="true" />
          </span>
          <span>Reach your daily goal and the day gets its tick.</span>
        </li>
        <li className="grid grid-cols-[1.875rem_minmax(0,1fr)] items-center gap-3.5">
          <Fire
            size={22}
            weight="fill"
            aria-hidden="true"
            className="justify-self-center text-orange-500"
          />
          <span>Days in a row make your streak.</span>
        </li>
      </ul>
    </OverviewRow>
  );
}
