import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { StopIcon as Stop } from "@phosphor-icons/react/Stop";
import type { AssistantCard as Card } from "@veolms/contracts";

import { getApiError } from "../../lib/api-error";
import { cn } from "../../lib/utils";
import {
  useAssistantName,
  useStopAssistantCard,
} from "../../services/assistant";
import { MessageText } from "../MessageText";
import { KIND_LABELS, StepIcon, STEP_STATE_NAMES } from "./assistantCardParts";

const FINISHED: ReadonlySet<Card["state"]> = new Set([
  "done",
  "failed",
  "stopped",
]);

/** What the reply's top line says about where the work stands. */
function stateText(card: Card, current: string | null): string {
  if (card.stopRequested && !FINISHED.has(card.state)) return "Stopping…";
  switch (card.state) {
    case "queued":
      return "Waiting for its turn…";
    case "running":
      return current ? `${current}…` : "Thinking…";
    case "waiting":
      return "Waiting for your answer";
    case "done":
      return "Done";
    case "failed":
      return "Didn't finish";
    case "stopped":
      return "Stopped";
  }
}

/**
 * Claude's reply to one message, written while it works, as on Claude.ai:
 * the text streams in, the line above it says what Claude is doing right
 * now, and every step it took folds out underneath. Links (pull request,
 * branch) and Stop sit at the end.
 */
export function AssistantReply({
  card,
  onError,
}: {
  card: Card & { text: string };
  onError: (message: string) => void;
}) {
  const stop = useStopAssistantCard(card.roomId);
  const name = useAssistantName();
  const finished = FINISHED.has(card.state);
  const working = !finished && card.state !== "waiting";
  const stopping = card.stopRequested && !finished;
  const current =
    [...card.steps].reverse().find((step) => step.state === "active")?.label ??
    null;
  const text = card.text.trim();
  // Steps are what Claude did; "Queued" alone is not worth a list.
  const steps = card.steps.filter((step) => step.label !== "Queued");

  return (
    <section
      aria-label={`${name}'s reply: ${card.title}`}
      className="flex w-full min-w-[min(15rem,100%)] flex-col gap-2 py-0.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-(--accent-soft) px-2 py-0.5 text-[0.72rem] font-semibold text-(--accent-ink)">
          {KIND_LABELS[card.kind]}
        </span>
        <span
          className={cn(
            "inline-flex min-w-0 items-center gap-1.5 text-[0.8rem] font-medium",
            card.state === "failed" ? "text-(--danger)" : "text-(--muted)",
          )}
          aria-live="polite"
        >
          {working && !stopping ? (
            <CircleNotch
              size={13}
              className="shrink-0 animate-spin text-(--accent-ink,var(--accent))"
              aria-hidden="true"
            />
          ) : null}
          <span className="truncate">{stateText(card, current)}</span>
        </span>
      </div>

      {text ? (
        <div className="min-w-0 break-words [overflow-wrap:anywhere] whitespace-pre-wrap text-(--text)">
          <MessageText text={text} />
          {working ? (
            <span
              aria-hidden="true"
              className="ml-0.5 inline-block h-[1.05em] w-[0.45em] translate-y-[0.15em] animate-pulse rounded-[2px] bg-(--accent) motion-reduce:animate-none"
            />
          ) : null}
        </div>
      ) : working ? (
        <p className="m-0 animate-pulse text-[0.9rem] text-(--muted) motion-reduce:animate-none">
          {current ? `${current}…` : `${name} is looking into it…`}
        </p>
      ) : null}

      {steps.length > 0 ? (
        <details className="group rounded-xl border border-(--chat-line) px-2.5 py-1.5">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[0.8rem] font-medium text-(--muted) select-none [&::-webkit-details-marker]:hidden">
            <CaretRight
              size={13}
              className="transition-transform group-open:rotate-90 motion-reduce:transition-none"
              aria-hidden="true"
            />
            {steps.length === 1 ? "1 step" : `${steps.length} steps`}
          </summary>
          <ol
            className="m-0 mt-1.5 flex list-none flex-col gap-1.5 p-0"
            aria-label="Steps"
          >
            {steps.map((step, index) => (
              <li
                key={`${index}-${step.label}`}
                className="flex items-start gap-2 text-[0.82rem] text-(--text)"
              >
                <StepIcon state={step.state} />
                <span className="min-w-0 break-words">{step.label}</span>
                <span className="sr-only">
                  , {STEP_STATE_NAMES[step.state]}
                </span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}

      {card.links.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {card.links.map((link) => (
            <a
              key={link.url}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-(--chat-line-strong) px-3 text-[0.8rem] font-medium text-(--accent-ink) no-underline hover:bg-(--chat-hover)"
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
