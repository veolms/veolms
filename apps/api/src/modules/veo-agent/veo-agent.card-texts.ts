import type { VeoAgentQuestion } from "@veolms/contracts";

import type { StoredDraft, StoredTicket } from "./veo-agent.cards.ts";
import type { FeatureUse, VeoAgentFeatures } from "./veo-agent.features.ts";
import type { AuditEntry } from "./veo-agent.repository.ts";
import {
  WRITER_VERSION,
  type VeoWriter,
  type WriteFor,
} from "./veo-agent.writer.ts";

/** A card that is not saved yet. */
interface NewCard {
  draft: unknown;
  question: unknown;
}

/** A new ticket: words added to one keep that ticket's title. */
const newTicketOf = (card: NewCard): StoredTicket | null => {
  const draft = card.draft as StoredDraft | null;
  return draft?.kind === "ticket" && !draft.target ? draft : null;
};

/** "What happens, and where?": not the ones that are picked from. */
function openQuestionOf(card: NewCard) {
  const draft = card.draft as StoredDraft | null;
  const question = card.question as VeoAgentQuestion | null;
  return draft?.kind === "ask" &&
    draft.awaiting === "details" &&
    question?.options.length === 0 &&
    // Nothing to go on in words that mean nothing.
    !draft.understanding?.meaningless
    ? { words: [draft.preamble, draft.itemText].join("\n").trim(), question }
    : null;
}

/**
 * Puts written texts on cards that are complete already, by the switches.
 * What is only tried out comes back as a job for after the answer.
 */
export function createCardTexts(deps: {
  writer: VeoWriter;
  features: Pick<VeoAgentFeatures, "usesFor">;
  audit: (entry: AuditEntry) => Promise<unknown>;
}) {
  const { writer, features, audit } = deps;

  async function put(
    who: WriteFor & { seq: number },
    cards: readonly NewCard[],
    parts: { tickets: boolean; question: boolean },
  ) {
    const tickets = parts.tickets
      ? cards.filter((card) => newTicketOf(card) !== null)
      : [];
    // One call at most: a list seldom has more than one thing to ask about.
    const asking = parts.question
      ? cards.find((card) => openQuestionOf(card) !== null)
      : undefined;
    if (tickets.length === 0 && !asking) return;
    const started = Date.now();
    const open = asking ? openQuestionOf(asking)! : null;
    const [texts, question] = await Promise.all([
      tickets.length > 0
        ? writer.tickets(
            who,
            tickets.map((card) => newTicketOf(card)!),
          )
        : [],
      open ? writer.question(who, open.words, open.question.text) : null,
    ]);
    if (!who.trial) {
      tickets.forEach((card, index) => {
        const { title, summary } = texts[index]!;
        card.draft = {
          ...newTicketOf(card)!,
          ...(title ? { title, titleWritten: true } : {}),
          ...(summary ? { summary } : {}),
        } satisfies StoredTicket;
      });
      if (open && question?.text) {
        asking!.question = { ...open.question, text: question.text };
      }
    }
    // Never the texts: only whether they passed, and how long it took.
    await audit({
      userId: who.userId,
      roomId: who.roomId,
      sourceSeq: who.seq,
      action: who.trial ? "trial" : "write",
      promptVersion: WRITER_VERSION,
      detail: {
        ...(tickets.length > 0
          ? { tickets: texts.map((text) => text.notes) }
          : {}),
        ...(question ? { question: question.note } : {}),
        tookMs: Date.now() - started,
      },
    });
  }

  /** Changes `cards`; what comes back is what to try out later, if any. */
  return async function writeTexts(
    who: Omit<WriteFor, "trial"> & { seq: number; isTeam: boolean },
    cards: readonly NewCard[],
  ): Promise<(() => Promise<void>) | null> {
    if (!cards.some((card) => newTicketOf(card) ?? openQuestionOf(card))) {
      return null;
    }
    const uses = await features.usesFor(who.isTeam);
    const parts = (wanted: FeatureUse) => ({
      tickets: uses.written_tickets === wanted,
      question: uses.written_questions === wanted,
    });
    const tried = parts("trial");
    // As they are now: the texts below are not what is tried out.
    const before = cards.map((card) => ({ ...card }));
    await put(who, cards, parts("on"));
    return tried.tickets || tried.question
      ? () => put({ ...who, trial: true }, before, tried)
      : null;
  };
}
