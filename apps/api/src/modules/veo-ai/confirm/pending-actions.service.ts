/**
 * Pending actions (chat-first design 5.2, 5.3): what a connected AI app
 * asked a person to confirm. P1 saves and reads them; the Confirm page and
 * route that run them come in P3.
 */
import type {
  PendingActionAnswer,
  PendingActionDraft,
  VeoAiDoor,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import * as repo from "./pending-actions.repository.ts";

/** For a connection that ends: in the caller's transaction (auth uses it). */
export { cancelWaitingOf } from "./pending-actions.repository.ts";

/** A request waits this long for the click (owner, 22 Dec: 24 hours). */
export const CONFIRM_EXPIRY_HOURS = 24;
/** Open requests one person may have at once (6.4). */
export const OPEN_CONFIRMS_LIMIT = 30;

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
      expiresAt: saved.expires_at.toISOString(),
      next: "Tell the person to confirm it in ProCodrr. Then call check_confirm with this confirmId.",
    };
  }

  /** The person's own request; any other id is not found. */
  async function get(actor: PendingActor, id: string) {
    if (!z.uuid().safeParse(id).success) throw notFound();
    await repo.expireDue(database, actor.id, now());
    const row = await repo.findForUser(database, actor.id, id);
    if (!row) throw notFound();
    return row;
  }

  /** The person's requests still waiting, newest first. */
  async function listOpen(actor: PendingActor) {
    await repo.expireDue(database, actor.id, now());
    return await repo.listWaiting(database, actor.id);
  }

  /** False when the thing changed after the AI asked: the click must refuse. */
  const isCurrent = (row: { stamp: string | null }, stamp: string | null) =>
    row.stamp === stamp;

  return { create, get, listOpen, isCurrent };
}

export type PendingActionService = ReturnType<
  typeof createPendingActionService
>;
