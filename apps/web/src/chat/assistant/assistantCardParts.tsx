import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { MinusCircleIcon as MinusCircle } from "@phosphor-icons/react/MinusCircle";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import type {
  AssistantCard as Card,
  AssistantCardStep,
} from "@veolms/contracts";

import { cn } from "../../lib/utils";

export const KIND_LABELS: Record<Card["kind"], string> = {
  fix: "Bug fix",
  build: "Feature",
  research: "Research",
  ask: "Question",
  review: "Review",
};

export function StepIcon({ state }: { state: AssistantCardStep["state"] }) {
  const common = "shrink-0";
  switch (state) {
    case "done":
      return (
        <CheckCircle
          size={17}
          weight="fill"
          className={cn(common, "text-(--success)")}
          aria-hidden="true"
        />
      );
    case "active":
      return (
        <CircleNotch
          size={17}
          className={cn(
            common,
            "animate-spin text-(--accent-ink,var(--accent))",
          )}
          aria-hidden="true"
        />
      );
    case "failed":
      return (
        <XCircle
          size={17}
          weight="fill"
          className={cn(common, "text-(--danger)")}
          aria-hidden="true"
        />
      );
    case "skipped":
      return (
        <MinusCircle
          size={17}
          className={cn(common, "text-(--muted)")}
          aria-hidden="true"
        />
      );
    default:
      return (
        <Circle
          size={17}
          className={cn(common, "text-(--muted)")}
          aria-hidden="true"
        />
      );
  }
}

export const STEP_STATE_NAMES: Record<AssistantCardStep["state"], string> = {
  done: "done",
  active: "in progress",
  failed: "failed",
  skipped: "skipped",
  pending: "not started",
};
