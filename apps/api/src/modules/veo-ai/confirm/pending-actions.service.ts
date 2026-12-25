/**
 * Pending actions (chat-first design 5.2, 5.3): what a connected AI app
 * asked a person to confirm. Saved and read here; confirm.service.ts runs
 * them after the person's click.
 */
import type {
  PendingActionAnswer,
  PendingActionDraft,
  VeoAiDoor,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { z } from "zod";
import { config } from "../../../config.ts";
import { createOutboxService } from "../../../events/outbox.service.ts";
import { AppError } from "../../../lib/errors.ts";
import * as repo from "./pending-actions.repository.ts";

/** For a connection that ends: in the caller's transaction (auth uses it). */
export { cancelWaitingOf } from "./pending-actions.repository.ts";

/** A request waits this long for the click (owner, 22 Dec: 24 hours). */
export const CONFIRM_EXPIRY_HOURS = 24;
/** Open requests one person may have at once (6.4). */
export const OPEN_CONFIRMS_LIMIT = 30;

/** A request still running after this long was cut off. */
const CUT_OFF_MS = 10 * 60_000;

const outbox = createOutboxService();

export interface PendingActor {
  id: string;
  connectionId?: string | null;
}

export type PendingRequest = PendingActionDraft & {
  door: VeoAiDoor;
  action: string;
};

const notFound = () =>
  new AppError(404, "CONFIRM_NOT_FOUND", "No such confirm request.");

export function createPendingActionService(options: {
  database: Kysely<Database>;
  now?: () => Date;
}) {
  const { database } = options;
  const now = () => options.now?.() ?? new Date();

  async function create(
    actor: PendingActor,
    request: PendingRequest,
  ): Promise<PendingActionAnswer> {
    const at = now();
    const saved = await repo.insertUnderLimit(
      database,
      {
        user_id: actor.id,
        connection_id: actor.connectionId ?? null,
        door: request.door,
        action: request.action,
        course_id: request.courseId,
        input: JSON.stringify(request.input),
        stamp: request.stamp,
        chat_summary: request.summary,
        page_summary: request.pageSummary,
        proof_asked: request.proof,
        expires_at: new Date(at.getTime() + CONFIRM_EXPIRY_HOURS * 3_600_000),
      },
      at,
      OPEN_CONFIRMS_LIMIT,
      // On the phone too: the chat's text, which names no learner.
      (trx, { id, appName }) =>
        outbox.publish(trx, {
          type: "ai.confirm_asked",
          version: 1,
          dedupeKey: `ai.confirm_asked:${id}`,
          occurredAt: at,
          payload: {
            recipientUserId: actor.id,
            confirmId: id,
            appName,
            summary: request.summary,
          },
        }),
    );
    if (!saved)
      throw new AppError(
        429,
        "VEO_AI_CONFIRM_LIMIT",
        `You have ${OPEN_CONFIRMS_LIMIT} requests waiting for a Confirm. Confirm or cancel some in ProCodrr, or wait until they expire (${CONFIRM_EXPIRY_HOURS} hours), then ask again.`,
      );
    return {
      status: "waiting_for_confirm",
      confirmId: saved.id,
      summary: request.summary,
      link: `${config.WEB_URL.replace(/\/$/u, "")}/confirm/${saved.id}`,
      expiresAt: saved.expires_at.toISOString(),
      next: "Tell the person to open the link and click Confirm. Then call check_confirm with this confirmId.",
    };
  }

  /** Ends what is overdue or was cut off, before anything is read. */
  async function settle(userId: string): Promise<void> {
    const at = now();
    await repo.expireDue(database, userId, at);
    await repo.failCutOff(
      database,
      userId,
      new Date(at.getTime() - CUT_OFF_MS),
      "It was cut off while it ran, so it may be partly done. Look before you ask again.",
    );
  }

  /** The person's own request; any other id is not found. */
  async function get(actor: PendingActor, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound();
    await settle(actor.id);
    const row = await repo.findForUser(database, actor.id, id);
    if (!row) throw notFound();
    return row;
  }

  /** The person's requests still waiting, newest first. */
  async function listOpen(actor: PendingActor) {
    await settle(actor.id);
    return await repo.listWaiting(database, actor.id);
  }

  /** The newest ones decided in the last 24 hours. */
  async function listRecent(actor: PendingActor) {
    await settle(actor.id);
    const since = new Date(now().getTime() - 24 * 3_600_000);
    return await repo.listDecided(database, actor.id, since, 20);
  }

  /** False when the thing changed after the AI asked: the click must refuse. */
  const isCurrent = (row: { stamp: string | null }, stamp: string | null) =>
    row.stamp === stamp;

  return { create, get, listOpen, listRecent, isCurrent };
}

export type PendingActionService = ReturnType<
  typeof createPendingActionService
>;
