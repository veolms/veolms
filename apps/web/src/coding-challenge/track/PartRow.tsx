import type { ChallengeMeResponse } from "@veolms/contracts";
import { ElevatedCard } from "../../components/ElevatedCard";
import { HAIRLINE } from "../../coding-practice/shared/ui";
import type { ChallengePart } from "../shared/challenge";
import {
  PART_TONE,
  PartNode,
  partStateText,
  railTone,
} from "../shared/PartNode";
import { Disclosure } from "./Disclosure";
import { ProblemRow } from "./ProblemRow";

const KICKERS = {
  working: "Working",
  in_progress: "Building now",
  locked: "Locked",
} as const;

const dayRange = ({ fromDay, toDay }: ChallengePart) =>
  fromDay === null
    ? ""
    : fromDay === toDay
      ? `Day ${fromDay}`
      : `Days ${fromDay} to ${toDay}`;

/** A piece of the line between two nodes; none on a phone, as drawn. */
const RAIL = "absolute left-5.25 hidden border-l-2 @min-[30rem]:block";

/** A part of the project: one quiet line, or a card with its stages. */
export function PartRow({
  me,
  part,
  previous,
  last,
  open,
  onToggle,
}: {
  me: ChallengeMeResponse;
  part: ChallengePart;
  /** The part above, if any. */
  previous: ChallengePart | undefined;
  last: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const locked = part.state === "locked";
  const working = part.state === "working";
  const days = dayRange(part);
  const items = part.stages.flatMap((stage) => stage.items);
  const body = (
    <Disclosure
      id={`challenge-part-${part.key}`}
      open={open}
      onToggle={onToggle}
      className={
        open
          ? "rounded-none! bg-[color-mix(in_srgb,var(--text)_5%,transparent)]! px-5 py-6 @min-[38rem]:px-8"
          : "px-3 py-2"
      }
      summary={
        open ? (
          <span className="grid min-w-0 flex-1 gap-2">
            <span className="text-sm font-bold text-(--text-secondary)">
              {KICKERS[part.state]}
              {days ? ` · ${days}` : ""}
            </span>
            <span className="text-[clamp(1.5rem,1.2rem+1.2vw,2rem)] leading-tight font-bold tracking-[-0.03em] wrap-anywhere">
              {part.name}
            </span>
            <span className="max-w-[48ch] text-base text-(--text-secondary)">
              {part.job}
            </span>
          </span>
        ) : (
          <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-5 gap-y-1">
            <span className="grid min-w-0 flex-[1_1_16rem] gap-0.5">
              <span
                className={`text-[1.0625rem] font-bold ${locked ? "text-(--muted)" : ""}`}
              >
                {part.name}
              </span>
              <span className="text-sm text-(--text-secondary)">
                {part.job}
              </span>
            </span>
            <span className="flex gap-x-3 text-sm @min-[38rem]:grid">
              <span className={`font-bold ${PART_TONE[part.state]}`}>
                {partStateText(part)}
              </span>
              <span className="text-(--muted)">{days}</span>
            </span>
          </span>
        )
      }
    >
      <dl
        className={`m-0 grid gap-x-8 gap-y-4 bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-5 pb-6 @min-[38rem]:grid-cols-2 @min-[38rem]:px-8 ${part.patterns.length ? "" : "@min-[38rem]:grid-cols-1!"}`}
      >
        <div className="grid content-start gap-1">
          <dt className="text-sm font-bold text-(--text)">
            {working ? "Now that it works" : "When it works"}
          </dt>
          <dd className="m-0 text-base text-(--text-secondary)">
            {part.worksText}
          </dd>
        </div>
        {part.patterns.length ? (
          <div className="grid content-start gap-1">
            <dt className="text-sm font-bold text-(--text)">
              {working ? "Patterns you used" : "Patterns you'll use"}
            </dt>
            <dd className="m-0 text-base text-(--text-secondary)">
              {part.patterns.map((pattern) => pattern.name).join(", ")}
            </dd>
          </div>
        ) : null}
      </dl>
      <div
        className={`grid gap-5 border-t px-5 py-6 @min-[38rem]:px-8 ${HAIRLINE}`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <h4 className="text-[1.0625rem] font-bold text-(--text)">Stages</h4>
          <p className="text-sm text-(--muted)">
            {part.stages.filter((stage) => stage.built).length} of{" "}
            {part.stages.length} built
          </p>
        </div>
        <ol className="m-0 grid list-none gap-6 p-0">
          {items.map((item) => (
            <ProblemRow key={item.assignmentId} me={me} item={item} />
          ))}
        </ol>
      </div>
    </Disclosure>
  );

  return (
    <li
      className={`relative grid min-w-0 gap-x-4 @min-[30rem]:grid-cols-[2.75rem_minmax(0,1fr)] ${open ? "" : "grid-cols-[2.75rem_minmax(0,1fr)]"}`}
    >
      {previous ? (
        <span
          aria-hidden="true"
          className={`${RAIL} -top-3 h-10 ${railTone(previous.state === "working")}`}
        />
      ) : null}
      {last ? null : (
        <span
          aria-hidden="true"
          className={`${RAIL} top-7 bottom-0 ${railTone(working)}`}
        />
      )}
      <span
        className={`relative pt-1.5 ${open ? "hidden @min-[30rem]:block" : ""}`}
      >
        <PartNode part={part} />
      </span>
      {open ? (
        <ElevatedCard as="div" className="min-w-0 overflow-hidden">
          {body}
        </ElevatedCard>
      ) : (
        <div className="min-w-0">{body}</div>
      )}
    </li>
  );
}
