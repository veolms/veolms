import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { WrenchIcon as Wrench } from "@phosphor-icons/react/Wrench";
import { ProgressRing } from "../../components/ProgressRing";
import type { ChallengePart } from "./challenge";

const built = (part: ChallengePart) =>
  part.stages.filter((stage) => stage.built).length;

export function partStateText(part: ChallengePart) {
  if (part.state === "working") return "Working";
  if (part.state === "locked") return "Locked";
  return `${built(part)} of ${part.stages.length} stages built`;
}

/** The line from one part to the next: solid once the upper one works. */
export const railTone = (built: boolean) =>
  built
    ? "border-(--found)"
    : "border-dashed border-[color-mix(in_srgb,var(--text)_22%,transparent)]";

/** The colour of the words; the node and the words say it without colour. */
export const PART_TONE = {
  working: "text-(--code-pass)",
  in_progress: "text-(--code-warn)",
  locked: "text-(--muted)",
} as const;

export function PartNode({ part }: { part: ChallengePart }) {
  const node = "relative z-10 grid size-11 place-items-center rounded-full";
  if (part.state === "working") {
    return (
      <span
        aria-hidden="true"
        className={`${node} bg-(--found) text-(--on-found)`}
      >
        <Check size={21} weight="bold" />
      </span>
    );
  }
  if (part.state === "locked") {
    return (
      <span
        aria-hidden="true"
        className={`${node} border-2 border-dashed border-[color-mix(in_srgb,var(--text)_26%,transparent)] bg-(--card-surface,var(--surface)) text-(--muted)`}
      >
        <Lock size={21} />
      </span>
    );
  }
  return (
    <ProgressRing
      share={built(part) / part.stages.length}
      stroke={2.5}
      arcClassName="stroke-(--code-warn)"
      className={`${node} bg-(--card-surface,var(--surface)) text-(--code-warn)`}
    >
      <Wrench size={20} aria-hidden="true" />
    </ProgressRing>
  );
}
