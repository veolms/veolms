import {
  CHAT_BODY_MAX_BYTES,
  CHAT_BODY_MAX_CHARS,
  assistantEffortSchema,
  type AssistantCard,
  type AssistantEffort,
  type AssistantReplyBlock,
  type AssistantCardKind,
  type AssistantCardLink,
  type AssistantCardState,
  type AssistantCardStep,
} from "@veolms/contracts";

import { currentActivityOf, replyTextOf } from "./assistant.blocks.ts";
import type { AssistantCardRow } from "./assistant.repository.ts";

export const CARD_KIND_LABELS: Record<AssistantCardKind, string> = {
  fix: "Bug fix",
  build: "Feature",
  research: "Research",
  ask: "Question",
  review: "Review",
};

export const CARD_STATE_LABELS: Record<AssistantCardState, string> = {
  queued: "Queued",
  running: "Working",
  waiting: "Waiting for you",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
};

const STEP_MARKS: Record<AssistantCardStep["state"], string> = {
  pending: "○",
  active: "…",
  done: "✓",
  failed: "✗",
  skipped: "–",
};

/** Steps kept when a card is too long for one chat message. */
const SHORT_STEPS = 12;

function fits(body: string): boolean {
  return (
    body.length <= CHAT_BODY_MAX_CHARS &&
    Buffer.byteLength(body) <= CHAT_BODY_MAX_BYTES
  );
}

function escapeLinkLabel(label: string): string {
  return label.replace(/[[\]]/g, "");
}

function compose(
  card: {
    kind: AssistantCardKind;
    title: string;
    state: AssistantCardState;
    steps: readonly AssistantCardStep[];
    links: readonly AssistantCardLink[];
    stopRequested: boolean;
  },
  steps: readonly AssistantCardStep[],
  links: readonly AssistantCardLink[],
  dropped: number,
): string {
  const state =
    card.stopRequested && !["done", "failed", "stopped"].includes(card.state)
      ? "Stopping"
      : CARD_STATE_LABELS[card.state];
  const lines = [`*${CARD_KIND_LABELS[card.kind]}* · ${state}`, card.title];
  if (steps.length > 0) {
    lines.push("");
    if (dropped > 0) lines.push(`… ${dropped} earlier steps`);
    for (const step of steps)
      lines.push(`${STEP_MARKS[step.state]} ${step.label}`);
  }
  if (links.length > 0) {
    lines.push("");
    lines.push(
      links
        .map((link) => `[${escapeLinkLabel(link.label)}](${link.url})`)
        .join(" · "),
    );
  }
  return lines.join("\n");
}

/**
 * The status card as chat text: what push notifications, search, older
 * apps and other channels show. The web app draws the same card from the
 * card's own data. Always fits in one chat message: older steps and extra
 * links are left out first.
 */
export function renderCardBody(card: {
  kind: AssistantCardKind;
  title: string;
  state: AssistantCardState;
  steps: readonly AssistantCardStep[];
  links: readonly AssistantCardLink[];
  stopRequested: boolean;
}): string {
  let body = compose(card, card.steps, card.links, 0);
  if (fits(body)) return body;
  const steps = card.steps.slice(-SHORT_STEPS);
  body = compose(card, steps, card.links, card.steps.length - steps.length);
  if (fits(body)) return body;
  body = compose(
    card,
    steps,
    card.links.slice(0, 3),
    card.steps.length - steps.length,
  );
  if (fits(body)) return body;
  return compose(card, [], [], card.steps.length).slice(0, CHAT_BODY_MAX_CHARS);
}

/** Room left for the live line and links under a streamed reply. */
const REPLY_TAIL_CHARS = 600;

/**
 * A streamed reply as chat text (push, search, the chat list, older apps):
 * what Claude has written so far, then, while it works, what it is doing
 * now, and its links. A reply too long for one message keeps its end.
 */
export function renderReplyBody(card: {
  text: string;
  state: AssistantCardState;
  steps: readonly AssistantCardStep[];
  links: readonly AssistantCardLink[];
  stopRequested: boolean;
  /** What Claude is doing now (from the reply's blocks), if known. */
  activity?: string | null;
}): string {
  const finished = isFinishedState(card.state);
  const lines: string[] = [];
  if (!finished) {
    const active = [...card.steps]
      .reverse()
      .find((step) => step.state === "active");
    const now = card.stopRequested
      ? "Stopping"
      : card.state === "queued"
        ? "Queued"
        : card.state === "waiting"
          ? "Waiting for you"
          : (card.activity ?? active?.label ?? "Working");
    lines.push(`_${now}…_`);
  }
  if (card.links.length > 0) {
    // As many links as fit the room under the reply (each URL may be long):
    // the message must never be too long to save. The card shows them all.
    const shown: string[] = [];
    for (const link of card.links) {
      const next = [
        ...shown,
        `[${escapeLinkLabel(link.label)}](${link.url})`,
      ].join(" · ");
      if (Buffer.byteLength(next) > REPLY_TAIL_CHARS * 2) break;
      shown.push(`[${escapeLinkLabel(link.label)}](${link.url})`);
    }
    if (shown.length > 0) lines.push(shown.join(" · "));
  }
  const tail = lines.join("\n\n");
  let text = card.text.trim();
  const room = CHAT_BODY_MAX_CHARS - REPLY_TAIL_CHARS;
  if (text.length > room) text = `…${text.slice(text.length - room + 1)}`;
  while (text && Buffer.byteLength(text) > CHAT_BODY_MAX_BYTES - 1500) {
    text = `…${text.slice(Math.ceil(text.length / 10))}`;
  }
  const body = [text, tail].filter(Boolean).join("\n\n");
  return body || (finished ? CARD_STATE_LABELS[card.state] : "_Working…_");
}

/** What a card's chat message says: a streamed reply, or the step list. */
export function renderCardMessage(row: AssistantCardRow): string {
  const card = presentCard(row);
  if (card.blocks.length > 0) {
    return renderReplyBody({
      ...card,
      text: replyTextOf(card.blocks),
      activity: currentActivityOf(card.blocks)?.slice(0, 120) ?? null,
    });
  }
  return card.text === null
    ? renderCardBody(card)
    : renderReplyBody({ ...card, text: card.text });
}

export function isFinishedState(state: AssistantCardState): boolean {
  return state === "done" || state === "failed" || state === "stopped";
}

function parseEffort(value: string | null): AssistantEffort | null {
  const parsed = assistantEffortSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function presentCard(row: AssistantCardRow): AssistantCard {
  return {
    id: row.id,
    roomId: row.room_id,
    messageSeq: row.message_seq === null ? null : Number(row.message_seq),
    requestSeq: Number(row.request_seq),
    kind: row.kind,
    title: row.title,
    state: row.state,
    steps: row.steps,
    links: row.links,
    text: row.text,
    blocks: Array.isArray(row.blocks)
      ? (row.blocks as AssistantReplyBlock[])
      : [],
    version: row.version,
    model: row.model,
    effort: parseEffort(row.effort),
    startedAt: row.started_at ? row.started_at.toISOString() : null,
    stopRequested: row.stop_requested_at !== null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    finishedAt: row.finished_at ? row.finished_at.toISOString() : null,
  };
}
