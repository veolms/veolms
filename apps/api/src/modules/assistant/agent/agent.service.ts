import { setTimeout as sleep } from "node:timers/promises";

import {
  ASSISTANT_LIMITS,
  type AssistantCardEvent,
  type AssistantCardResponse,
  type AssistantCreateCardRequest,
  type AssistantReplyOp,
  type AssistantUpdateCardResponse,
  type AssistantHeartbeatRequest,
  type AssistantInboxAckRequest,
  type AssistantInboxMessage,
  type AssistantInboxResponse,
  type AssistantInboxStop,
  type AssistantOptions,
  type AssistantSendRequest,
  type AssistantSendResponse,
  type AssistantUpdateCardRequest,
  type ChatMessage,
} from "@veolms/contracts";
import { CLAUDE_ASSISTANT_USER_ID } from "@veolms/database";

import { listPlatformRoleNames } from "../../authorization/index.ts";
import { applyReplyOps } from "../shared/assistant.blocks.ts";
import { AssistantErrors } from "../shared/assistant.errors.ts";
import { optionsOf } from "../shared/assistant.options.ts";
import {
  isFinishedState,
  presentCard,
  renderCardMessage,
} from "../shared/assistant.cards.ts";
import type { AssistantCardRow } from "../shared/assistant.repository.ts";
import type { AssistantRuntime } from "../shared/assistant.runtime.ts";
import { isValidAck, planInboxPage } from "./agent.inbox.ts";

/** How often a waiting inbox call looks again. */
const POLL_INTERVAL_MS = 1500;

/** How often a card's chat message follows the reply while it streams. */
const MESSAGE_REDRAW_MS = 3000;

/**
 * The live change open chats apply (`assistant.card`). Changes the app
 * cannot apply from blocks alone (title, steps, whole text) send none: the
 * app loads the card.
 */
export function cardEvent(
  before: AssistantCardRow,
  after: AssistantCardRow,
  ops: readonly AssistantReplyOp[],
  patch: AssistantUpdateCardRequest,
): AssistantCardEvent {
  const base = {
    roomId: after.room_id,
    cardId: after.id,
    version: after.version,
  };
  if (
    patch.title !== undefined ||
    patch.steps !== undefined ||
    patch.text !== undefined
  ) {
    return { ...base, change: null };
  }
  const iso = (value: Date | null) => (value ? value.toISOString() : null);
  const card = presentCard(after);
  return {
    ...base,
    change: {
      ops: [...ops],
      ...(after.state !== before.state ? { state: after.state } : {}),
      ...(patch.links !== undefined ? { links: card.links } : {}),
      ...(after.model !== before.model ? { model: after.model } : {}),
      ...(after.effort !== before.effort ? { effort: card.effort } : {}),
      ...(iso(after.started_at) !== iso(before.started_at)
        ? { startedAt: iso(after.started_at) }
        : {}),
      ...(iso(after.finished_at) !== iso(before.finished_at)
        ? { finishedAt: iso(after.finished_at) }
        : {}),
      updatedAt: after.updated_at.toISOString(),
    },
  };
}

/** The first steps every new card shows. */
const DEFAULT_STEPS = [{ label: "Queued", state: "done" as const }];

/** Files the agent may attach: what people can preview or download safely. */
const AGENT_UPLOAD_TYPES = [
  /^image\/(png|jpeg|webp|gif)$/u,
  /^video\/(mp4|webm)$/u,
  /^application\/(pdf|json|zip)$/u,
  /^text\/(plain|markdown|csv)$/u,
];

export function isAgentUploadType(mimeType: string): boolean {
  const base = mimeType.split(";")[0]!.trim().toLowerCase();
  return AGENT_UPLOAD_TYPES.some((pattern) => pattern.test(base));
}

/**
 * What the agent service does through the LMS: read new messages and stop
 * clicks (the inbox), confirm what it has saved, check in, post and update
 * status cards, and write messages and files as the assistant.
 */
export function createAgentService(runtime: AssistantRuntime) {
  const { database, repository, chat } = runtime;
  const assistantId = CLAUDE_ASSISTANT_USER_ID;

  async function assertConversation(roomId: string) {
    const conversation = await repository.findConversation(database, roomId);
    if (!conversation || conversation.assistant_id !== assistantId) {
      throw AssistantErrors.roomNotFound();
    }
    return conversation;
  }

  function toInboxMessage(
    message: ChatMessage,
    platformRoles: string[],
    options: AssistantOptions,
  ): AssistantInboxMessage {
    return {
      kind: "message",
      roomId: message.roomId,
      seq: message.seq,
      sender: {
        id: message.sender!.id,
        name: message.sender!.name,
        role: message.sender!.role,
        platformRoles,
      },
      body: message.body,
      replyToSeq:
        message.replyTo && !message.replyTo.roomId ? message.replyTo.seq : null,
      attachments: message.attachments.map((attachment) => ({
        id: attachment.id,
        kind: attachment.kind,
        name: attachment.name,
        mimeType: attachment.mimeType,
        size: attachment.size,
        width: attachment.width,
        height: attachment.height,
        durationMs: attachment.durationMs,
      })),
      sentAt: message.createdAt,
      options,
    };
  }

  /** One look at every conversation: what is new, plus stop clicks. */
  async function collect(
    limit: number,
  ): Promise<AssistantInboxResponse["items"]> {
    const items: AssistantInboxResponse["items"] = [];
    const conversations = await repository.listConversations(
      database,
      assistantId,
    );
    const lastSeqs = await chat.lastSeqs(conversations.map((c) => c.room_id));
    const rolesByUser = new Map<string, string[]>();

    for (const conversation of conversations) {
      if (items.length >= limit) break;
      const delivered = Number(conversation.delivered_seq);
      const last = lastSeqs.get(conversation.room_id) ?? 0;
      if (last <= delivered) continue;

      // Someone who may no longer use the assistant: nothing of theirs is
      // delivered, and the position moves on so it is not read again.
      if (!(await chat.canUseAssistant(conversation.user_id))) {
        await repository.advanceDelivered(database, conversation.room_id, last);
        continue;
      }
      const page = await chat.messagesAfter(
        conversation.room_id,
        delivered,
        limit - items.length,
      );
      const plan = planInboxPage(page, assistantId);
      if (plan.skipTo !== null) {
        await repository.advanceDelivered(
          database,
          conversation.room_id,
          plan.skipTo,
        );
      }
      for (const message of plan.deliver) {
        const senderId = message.sender!.id;
        let roles = rolesByUser.get(senderId);
        if (!roles) {
          roles = await listPlatformRoleNames(database, senderId);
          rolesByUser.set(senderId, roles);
        }
        items.push(toInboxMessage(message, roles, optionsOf(conversation)));
      }
    }

    const stops = await repository.listPendingStops(database, assistantId);
    for (const stop of stops) {
      const item: AssistantInboxStop = {
        kind: "stop",
        roomId: stop.room_id,
        cardId: stop.id,
        requestedAt: (stop.stop_requested_at ?? new Date()).toISOString(),
      };
      items.push(item);
    }
    return items;
  }

  /** When each card's chat message was last redrawn (this process). */
  const lastEdits = new Map<string, number>();
  const pendingEdits = new Map<string, NodeJS.Timeout>();

  async function redrawMessage(cardId: string) {
    const card = await repository.findCard(database, cardId);
    if (!card || card.message_seq === null) return;
    lastEdits.set(cardId, Date.now());
    await chat.edit(
      assistantId,
      card.room_id,
      Number(card.message_seq),
      renderCardMessage(card),
    );
  }

  /**
   * The chat message (push, search, the chat list) follows the reply at
   * most every few seconds; the open chat gets every change live through
   * `assistant.card`. A skipped redraw happens when the wait is over.
   */
  async function redrawSoon(cardId: string, now: boolean) {
    const timer = pendingEdits.get(cardId);
    const since = Date.now() - (lastEdits.get(cardId) ?? 0);
    if (now || since >= MESSAGE_REDRAW_MS) {
      if (timer) clearTimeout(timer);
      pendingEdits.delete(cardId);
      await redrawMessage(cardId);
      return;
    }
    if (timer) return;
    pendingEdits.set(
      cardId,
      setTimeout(() => {
        pendingEdits.delete(cardId);
        redrawMessage(cardId).catch(() => undefined);
      }, MESSAGE_REDRAW_MS - since).unref(),
    );
  }

  function forgetCard(cardId: string) {
    const timer = pendingEdits.get(cardId);
    if (timer) clearTimeout(timer);
    pendingEdits.delete(cardId);
    lastEdits.delete(cardId);
    if (lastEdits.size > 500) {
      const old = Date.now() - 10 * 60_000;
      for (const [id, at] of lastEdits) if (at < old) lastEdits.delete(id);
    }
  }

  async function sendCardMessage(card: AssistantCardRow) {
    const body = renderCardMessage(card);
    const result = await chat.send(assistantId, card.room_id, {
      // The card's id: a retry never posts a second card.
      clientId: card.id,
      body,
      replyToSeq: Number(card.request_seq),
    });
    return (
      (await repository.updateCard(database, card.id, {
        message_seq: result.message.seq,
      })) ?? card
    );
  }

  /** A card whose message could not be posted: tried again, a few times. */
  function postLater(cardId: string, attempt = 1) {
    if (attempt > 4) return;
    setTimeout(() => {
      void (async () => {
        const card = await repository.findCard(database, cardId);
        if (!card || card.message_seq !== null) return;
        await sendCardMessage(card);
        // The card may have changed while this was waiting (its final
        // words, "done"): the message shows it as it is now.
        await redrawMessage(cardId);
      })().catch(() => postLater(cardId, attempt + 1));
    }, 5_000 * attempt).unref();
  }

  return {
    /** New items, waiting up to `waitSeconds` when there are none. */
    async inbox(query: {
      waitSeconds: number;
      limit: number;
    }): Promise<AssistantInboxResponse> {
      const deadline = Date.now() + query.waitSeconds * 1000;
      for (;;) {
        const items = await collect(query.limit);
        if (items.length > 0 || Date.now() + POLL_INTERVAL_MS > deadline) {
          return { items };
        }
        await sleep(POLL_INTERVAL_MS);
      }
    },

    /** Confirms saved items: read positions move forward only. */
    async ack(input: AssistantInboxAckRequest) {
      const roomIds = [...new Set(input.messages.map((m) => m.roomId))];
      const lastSeqs = await chat.lastSeqs(roomIds);
      for (const roomId of roomIds) {
        const conversation = await repository.findConversation(
          database,
          roomId,
        );
        if (!conversation || conversation.assistant_id !== assistantId)
          continue;
        const highest = Math.max(
          ...input.messages
            .filter((m) => m.roomId === roomId)
            .map((m) => m.seq),
        );
        if (isValidAck(highest, lastSeqs.get(roomId))) {
          await repository.advanceDelivered(database, roomId, highest);
          // The person's ticks turn blue: Claude has their message.
          chat.markRead(assistantId, roomId, highest);
        }
      }
      await repository.markStopsDelivered(database, assistantId, input.stops);
      return { ok: true as const };
    },

    async heartbeat(input: AssistantHeartbeatRequest) {
      await repository.upsertHeartbeat(database, assistantId, {
        version: input.version ?? null,
        info: {
          running: input.running,
          queued: input.queued,
          problem: input.problem ?? null,
        },
      });
      return { ok: true as const };
    },

    /** Posts a request's status card; the same id returns the same card. */
    async createCard(
      input: AssistantCreateCardRequest,
    ): Promise<AssistantCardResponse> {
      const conversation = await assertConversation(input.roomId);
      let card = await repository.findCard(database, input.id);
      if (card && card.room_id !== input.roomId)
        throw AssistantErrors.cardNotFound();
      if (!card) {
        card =
          (await repository.insertCard(database, {
            id: input.id,
            roomId: input.roomId,
            requestSeq: input.requestSeq,
            requesterId: conversation.user_id,
            kind: input.kind,
            title: input.title,
            steps: input.steps ?? DEFAULT_STEPS,
            text: input.text,
          })) ??
          (await repository.findCardByRequest(
            database,
            input.roomId,
            input.requestSeq,
          ));
      }
      if (!card) throw AssistantErrors.cardNotFound();
      if (card.message_seq === null) card = await sendCardMessage(card);
      return { card: presentCard(card) };
    },

    /**
     * Changes a card: its blocks (one locked change at a time, counted by
     * `version`), state, links. Open chats get the change live; the chat
     * message follows. Finished cards stay finished.
     */
    async updateCard(
      cardId: string,
      patch: AssistantUpdateCardRequest,
    ): Promise<AssistantUpdateCardResponse> {
      const ops = patch.ops ?? [];
      const result = await database.transaction().execute(async (trx) => {
        const card = await repository.lockCard(trx, cardId);
        if (!card) throw AssistantErrors.cardNotFound();
        await assertConversation(card.room_id);
        if (isFinishedState(card.state)) {
          const changes =
            (patch.state !== undefined && patch.state !== card.state) ||
            patch.steps !== undefined ||
            patch.links !== undefined ||
            patch.text !== undefined ||
            patch.title !== undefined ||
            ops.length > 0;
          if (changes) throw AssistantErrors.cardFinished();
          return { before: card, after: card, changed: false };
        }
        const blocks =
          ops.length > 0
            ? applyReplyOps(presentCard(card).blocks, ops)
            : undefined;
        const after =
          (await repository.updateCard(trx, cardId, {
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.state !== undefined ? { state: patch.state } : {}),
            ...(patch.steps !== undefined ? { steps: patch.steps } : {}),
            ...(patch.links !== undefined ? { links: patch.links } : {}),
            ...(patch.text !== undefined ? { text: patch.text } : {}),
            ...(blocks !== undefined ? { blocks } : {}),
            ...(patch.model !== undefined ? { model: patch.model } : {}),
            ...(patch.effort !== undefined ? { effort: patch.effort } : {}),
            started:
              patch.state === "running" || (ops.length > 0 && !card.started_at),
            finished: patch.state !== undefined && isFinishedState(patch.state),
            bumpVersion: true,
          })) ?? card;
        return { before: card, after, changed: true };
      });

      let { after } = result;
      const { before } = result;
      if (result.changed) {
        await chat.publishCardChange({
          roomId: after.room_id,
          cardId: after.id,
          version: after.version,
          json: JSON.stringify(cardEvent(before, after, ops, patch)),
        });
        const finished = isFinishedState(after.state);
        // The change is saved and live. Its chat message following it is a
        // copy: when that fails the agent must not hear "failed", or it
        // sends the same words again (they would show twice). The next
        // change posts or redraws the message again.
        if (after.message_seq === null) {
          const unposted = after;
          after = await sendCardMessage(after).catch(() => after);
          if (after.message_seq !== null) lastEdits.set(after.id, Date.now());
          else postLater(unposted.id);
        } else {
          // State, links, title and steps show at once; words may wait.
          const now =
            after.state !== before.state ||
            patch.links !== undefined ||
            patch.title !== undefined ||
            patch.steps !== undefined ||
            patch.text !== undefined ||
            finished;
          await redrawSoon(after.id, now).catch(() => undefined);
        }
        if (finished) forgetCard(after.id);
      }
      return {
        card: {
          id: after.id,
          messageSeq:
            after.message_seq === null ? null : Number(after.message_seq),
          state: after.state,
          version: after.version,
          stopRequested: after.stop_requested_at !== null,
        },
      };
    },

    async send(
      roomId: string,
      input: AssistantSendRequest,
    ): Promise<AssistantSendResponse> {
      await assertConversation(roomId);
      const result = await chat.send(assistantId, roomId, input);
      return { seq: result.message.seq, duplicate: result.duplicate };
    },

    async upload(
      roomId: string,
      file: { name: string; mimeType: string; bytes: Buffer },
    ) {
      await assertConversation(roomId);
      if (file.bytes.length > ASSISTANT_LIMITS.uploadMaxBytes) {
        throw AssistantErrors.fileTooLarge(ASSISTANT_LIMITS.uploadMaxBytes);
      }
      if (file.bytes.length === 0 || !isAgentUploadType(file.mimeType)) {
        throw AssistantErrors.fileType();
      }
      return chat.uploadFile(assistantId, roomId, file);
    },

    async readFile(roomId: string, uploadId: string) {
      await assertConversation(roomId);
      return chat.readFile(assistantId, roomId, uploadId);
    },
  };
}

export type AgentService = ReturnType<typeof createAgentService>;
