import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { StopIcon as Stop } from "@phosphor-icons/react/Stop";
import type {
  AssistantCard as Card,
  AssistantImageBlock,
} from "@veolms/contracts";
import type { ReactNode } from "react";

import { getApiError } from "../../lib/api-error";
import { useStopAssistantCard } from "../../services/assistant";
import { cn } from "../../lib/utils";
import { AssistantBlocksReply } from "./AssistantBlocksReply";
import { AssistantReply } from "./AssistantReply";
import { KIND_LABELS, StepIcon, STEP_STATE_NAMES } from "./assistantCardParts";

const STATE_LABELS: Record<Card["state"], string> = {
  queued: "Queued",
  running: "Working",
  waiting: "Waiting for you",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
};

const FINISHED: ReadonlySet<Card["state"]> = new Set([
  "done",
  "failed",
  "stopped",
]);

/**
 * An assistant request's status card, drawn inside Claude's chat bubble:
 * what kind of request, where it stands, its steps, its links and Stop.
 * The message underneath carries the same as text (push, search).
 */
export function AssistantCard({
  card,
  onError,
  renderImage = () => null,
}: {
  card: Card;
  onError: (message: string) => void;
  renderImage?: (block: AssistantImageBlock) => ReactNode;
}) {
  const stop = useStopAssistantCard(card.roomId);
  if (card.blocks.length > 0) {
    return (
      <AssistantBlocksReply
        card={card}
        onError={onError}
        renderImage={renderImage}
      />
    );
  }
  if (card.text !== null) {
    return (
      <AssistantReply card={{ ...card, text: card.text }} onError={onError} />
    );
  }
  const finished = FINISHED.has(card.state);
  const stopping = card.stopRequested && !finished;

  return (
    <section
      aria-label={`${KIND_LABELS[card.kind]}: ${card.title}`}
      className="flex w-full min-w-[min(15rem,100%)] flex-col gap-2 py-0.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-(--accent-soft) px-2 py-0.5 text-[0.72rem] font-semibold text-(--accent-ink)">
          {KIND_LABELS[card.kind]}
        </span>
        <span
          className={cn(
            "inline-flex items-center gap-1 text-[0.78rem] font-medium",
            card.state === "failed" ? "text-(--danger)" : "text-(--muted)",
          )}
          aria-live="polite"
        >
          {card.state === "running" && !stopping ? (
            <CircleNotch
              size={13}
              className="animate-spin"
              aria-hidden="true"
            />
          ) : null}
          {stopping ? "Stopping…" : STATE_LABELS[card.state]}
        </span>
      </div>
      <p className="m-0 min-w-0 break-words text-[0.92rem] font-semibold text-(--text)">
        {card.title}
      </p>
      {card.steps.length > 0 ? (
        <ol
          className="m-0 flex list-none flex-col gap-1.5 p-0"
          aria-label="Steps"
        >
          {card.steps.map((step, index) => (
            <li
              key={`${index}-${step.label}`}
              className={cn(
                "flex items-center gap-2 text-[0.84rem]",
                step.state === "pending" || step.state === "skipped"
                  ? "text-(--muted)"
                  : "text-(--text)",
              )}
            >
              <StepIcon state={step.state} />
              <span className="min-w-0 break-words">{step.label}</span>
              <span className="sr-only">, {STEP_STATE_NAMES[step.state]}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {card.links.length > 0 ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {card.links.map((link) => (
            <a
              key={link.url}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[0.84rem] font-medium text-(--accent-ink) underline-offset-2 hover:underline"
            >
              {link.label}
              <ArrowSquareOut size={13} aria-hidden="true" />
            </a>
          ))}
        </div>
      ) : null}
      {!finished ? (
        <div>
          <button
            type="button"
            disabled={stopping || stop.isPending}
            onClick={() =>
              stop.mutate(card.id, {
                onError: (error) => onError(getApiError(error).message),
              })
            }
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-(--chat-line-strong) bg-transparent px-3 text-[0.8rem] font-medium text-(--text) hover:bg-(--chat-hover) disabled:cursor-default disabled:opacity-60"
          >
            <Stop size={14} weight="fill" aria-hidden="true" />
            {stopping ? "Stopping…" : "Stop"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
