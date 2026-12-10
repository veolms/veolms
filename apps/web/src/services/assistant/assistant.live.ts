import type { QueryClient } from "@tanstack/react-query";
import type {
  AssistantCard,
  AssistantCardEvent,
  AssistantCardListResponse,
  AssistantReplyBlock,
  AssistantReplyOp,
} from "@veolms/contracts";

import { assistantKeys } from "./assistant.keys";
import { assistantService } from "./assistant.service";

/** Past this many blocks the server trims old steps: load instead. */
const TRIM_FROM_BLOCKS = 280;

/** The reply's blocks after a live change (as the server applies it). */
export function applyReplyOps(
  blocks: readonly AssistantReplyBlock[],
  ops: readonly AssistantReplyOp[],
): AssistantReplyBlock[] {
  const next = [...blocks];
  const at = new Map(next.map((block, index) => [block.id, index]));
  for (const op of ops) {
    if (op.op === "put") {
      const index = at.get(op.block.id);
      if (index === undefined) {
        at.set(op.block.id, next.length);
        next.push(op.block);
      } else {
        next[index] = op.block;
      }
      continue;
    }
    const index = at.get(op.id);
    const block = index === undefined ? undefined : next[index];
    if (!block) {
      at.set(op.id, next.length);
      next.push({ id: op.id, type: "text", text: op.text });
    } else if (block.type === "text" || block.type === "thinking") {
      next[index!] = { ...block, text: block.text + op.text };
    }
  }
  return next;
}

function applyChange(
  card: AssistantCard,
  event: AssistantCardEvent & {
    change: NonNullable<AssistantCardEvent["change"]>;
  },
): AssistantCard {
  const { change } = event;
  return {
    ...card,
    version: event.version,
    blocks:
      change.ops.length > 0
        ? applyReplyOps(card.blocks, change.ops)
        : card.blocks,
    ...(change.state !== undefined ? { state: change.state } : {}),
    ...(change.links !== undefined ? { links: change.links } : {}),
    ...(change.model !== undefined ? { model: change.model } : {}),
    ...(change.effort !== undefined ? { effort: change.effort } : {}),
    ...(change.startedAt !== undefined ? { startedAt: change.startedAt } : {}),
    ...(change.finishedAt !== undefined
      ? { finishedAt: change.finishedAt }
      : {}),
    ...(change.stopRequested !== undefined
      ? { stopRequested: change.stopRequested }
      : {}),
    updatedAt: change.updatedAt,
  };
}

/** Cards being loaded again after a missed change (one load each). */
const reloading = new Map<string, Promise<void>>();

function replaceCard(client: QueryClient, card: AssistantCard) {
  client.setQueryData<AssistantCardListResponse>(
    assistantKeys.cards(card.roomId),
    (list) =>
      list
        ? {
            ...list,
            cards: list.cards.map((current) =>
              current.id === card.id && current.version <= card.version
                ? card
                : current,
            ),
          }
        : list,
  );
}

/** Cards that changed again while being loaded: loaded once more after. */
const reloadAgain = new Set<string>();

function reloadCard(client: QueryClient, cardId: string) {
  if (reloading.has(cardId)) {
    // A change that came during the load (say the final "Done") may not be
    // in it: load again when it ends, rather than dropping the change.
    reloadAgain.add(cardId);
    return;
  }
  const load = assistantService
    .getCard(cardId)
    .then(({ card }) => replaceCard(client, card))
    .catch(() => undefined)
    .finally(() => {
      reloading.delete(cardId);
      if (reloadAgain.delete(cardId)) reloadCard(client, cardId);
    });
  reloading.set(cardId, load);
}

/**
 * A live change to a reply (`assistant.card` on the chat stream): applied
 * when it is the next one; a gap, or a change too big to send, loads the
 * card again. Chats not open here ignore it (they load on opening).
 */
export function applyAssistantCardEvent(
  client: QueryClient,
  event: AssistantCardEvent,
) {
  const key = assistantKeys.cards(event.roomId);
  const list = client.getQueryData<AssistantCardListResponse>(key);
  if (!list) return;
  const card = list.cards.find((current) => current.id === event.cardId);
  if (!card) {
    void client.invalidateQueries({ queryKey: key });
    return;
  }
  if (event.version <= card.version) return;
  if (
    event.change &&
    event.version === card.version + 1 &&
    card.blocks.length < TRIM_FROM_BLOCKS
  ) {
    const change = event.change;
    client.setQueryData<AssistantCardListResponse>(key, {
      ...list,
      cards: list.cards.map((current) =>
        current.id === card.id
          ? applyChange(current, { ...event, change })
          : current,
      ),
    });
    return;
  }
  reloadCard(client, event.cardId);
}
