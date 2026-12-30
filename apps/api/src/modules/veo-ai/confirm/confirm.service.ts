import type {
  AiAction,
  AiActionDetail,
  AiActionsResponse,
  ConfirmAiActionRequest,
  VeoAiDoor,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";
import { AppError } from "../../../lib/errors.ts";
import type { AiConnectionService } from "../../auth/ai-connections/ai-connections.service.ts";
import type { ProofCheck } from "../../auth/ai-connections/fresh-proof.ts";
import type { PlatformSettingsService } from "../../platform/index.ts";
import {
  changesOf,
  contextFor,
  stampOf,
  withFiles,
  type LabRun,
  type Look,
} from "../actions/action.ts";
import type { Call } from "../actions/act-as.ts";
import { findJob, type ToolActor } from "../tools/registry.ts";
import type { VeoAiRunnerDeps } from "../tools/runner-deps.ts";
import * as repo from "./pending-actions.repository.ts";
import type { PendingActionService } from "./pending-actions.service.ts";

/** Undo works this long after the click (chat-first design 5.3). */
export const UNDO_MINUTES = 10;

/** A lab goes to learners only when its own answer passes its tests, as run
 * just now in the person's browser. The request keeps waiting otherwise. */
function checkLabRun({ runs }: Look, labRun: LabRun | undefined): void {
  if (!runs) return;
  if (labRun?.suiteHash !== runs.suiteHash)
    throw new AppError(
      400,
      "LAB_RUN_NEEDED",
      "Run the lab's tests on this page first.",
    );
  if (!labRun.solutionPassed)
    throw new AppError(
      409,
      "LAB_ANSWER_FAILS",
      "The lab's own answer does not pass its tests. Change the lab first.",
    );
}

/** The person at the browser, who clicks. */
export interface Clicker {
  id: string;
  sessionId: string;
  roles: readonly string[];
  ip: string;
}

const refuse = (code: string, message: string) =>
  new AppError(409, code, message);

/**
 * What our own page does with a request an AI app made: shows it in full,
 * and runs it once, only if nothing changed since it was asked.
 */
export function createConfirmService({
  database,
  jobs,
  pending,
  connections,
  platformSettings,
  checkProof,
  logger,
  now = () => new Date(),
}: {
  database: Kysely<Database>;
  jobs: Pick<VeoAiRunnerDeps, "tools" | "services" | "readServices">;
  pending: Pick<
    PendingActionService,
    "get" | "listOpen" | "listRecent" | "isCurrent"
  >;
  connections: Pick<AiConnectionService, "accountState">;
  platformSettings: Pick<PlatformSettingsService, "allowsAiApps">;
  checkProof: ProofCheck;
  logger: Pick<FastifyBaseLogger, "error">;
  now?: () => Date;
}) {
  const undoUntil = (row: repo.PendingRow): Date | null =>
    row.decided_at &&
    ["done", "failed"].includes(row.state) &&
    row.result?.undo?.length
      ? new Date(row.decided_at.getTime() + UNDO_MINUTES * 60_000)
      : null;

  function present(row: repo.PendingRow): AiAction {
    const until = undoUntil(row);
    return {
      id: row.id,
      appName: row.app_name,
      door: row.door as VeoAiDoor,
      action: row.action,
      summary: row.page_summary,
      state: row.state,
      proofNeeded: row.proof_asked,
      error: row.result?.error ?? null,
      createdAt: row.created_at.toISOString(),
      expiresAt: row.expires_at.toISOString(),
      decidedAt: row.decided_at?.toISOString() ?? null,
      undoUntil: until && until > now() ? until.toISOString() : null,
    };
  }

  /** The request's action as it would run now, for this person. */
  async function prepare(
    row: repo.PendingRow,
    actor: ToolActor,
    labRun?: LabRun,
  ) {
    const spec = findJob(jobs.tools, row.door as VeoAiDoor, row.action)?.spec;
    const input = spec?.input.safeParse(row.input);
    if (!spec || !input?.success)
      throw refuse(
        "CONFIRM_CHANGED",
        "ProCodrr changed since your chat asked. Ask again.",
      );
    const look = await withFiles(
      spec,
      jobs.readServices,
      input.data,
      await spec.look(contextFor(jobs.readServices, actor), input.data),
    );
    const calls = await spec.calls(input.data, look, labRun);
    return {
      look,
      calls,
      changed: !pending.isCurrent(row, stampOf(look)),
      failureOf: (answers: readonly unknown[]) => spec.failure?.(answers),
      undoOf: (answers: readonly unknown[]) =>
        spec.undo?.(input.data, answers) ?? [],
    };
  }

  const actorOf = (clicker: Clicker, row: repo.PendingRow): ToolActor => ({
    id: clicker.id,
    roles: clicker.roles,
    connectionId: row.connection_id,
    ip: clicker.ip,
  });

  /** Runs the calls in order; the first that fails stops the rest. */
  async function run(actor: ToolActor, calls: readonly Call[]) {
    const api = jobs.services.actAs(actor);
    const answers: unknown[] = [];
    try {
      for (const call of calls) answers.push(await api.send(call));
      return { answers, error: undefined };
    } catch (error) {
      if (!(error instanceof AppError))
        logger.error({ err: error }, "A confirmed AI action failed");
      const why =
        error instanceof AppError ? error.message : "Something went wrong.";
      return {
        answers,
        error: answers.length
          ? `${answers.length} of ${calls.length} were done, then it stopped: ${why}`
          : why,
      };
    }
  }

  /**
   * Saves how a run ended. One that took so long that it was already told as
   * cut off (only that ends a running request) is put right.
   */
  async function finish(
    id: string,
    to: Parameters<typeof repo.moveOn>[2],
  ): Promise<void> {
    if (
      !(await repo.moveOn(database, { id, state: "running" }, to)) &&
      !(await repo.moveOn(database, { id, state: "failed" }, to))
    )
      logger.error({ confirmId: id }, "How an AI action ended was not saved");
  }

  async function list(clicker: Clicker): Promise<AiActionsResponse> {
    const waiting = await pending.listOpen(clicker);
    const recent = await pending.listRecent(clicker);
    return { waiting: waiting.map(present), recent: recent.map(present) };
  }

  /** The whole request, exactly as it will be applied. */
  async function detail(clicker: Clicker, id: string): Promise<AiActionDetail> {
    const row = await pending.get(clicker, id);
    const shown = {
      changes: [],
      warning: null,
      changed: false,
      runsLab: null,
    };
    if (row.state !== "waiting") return { ...present(row), ...shown };
    await repo.markSeen(database, row.id, now());
    try {
      const { look, calls, changed } = await prepare(
        row,
        actorOf(clicker, row),
      );
      return {
        ...present(row),
        changes: changesOf(look, calls) as AiActionDetail["changes"],
        warning: look.warning ?? null,
        changed,
        runsLab: look.runs?.labId ?? null,
      };
    } catch (error) {
      // Gone, or no longer theirs: it cannot be confirmed any more.
      if (error instanceof AppError && error.statusCode < 500)
        return { ...present(row), ...shown, changed: true };
      throw error;
    }
  }

  const reread = async (clicker: Clicker, id: string) =>
    present(await pending.get(clicker, id));

  async function waitingRow(clicker: Clicker, id: string) {
    const row = await pending.get(clicker, id);
    if (row.state !== "waiting")
      throw refuse("CONFIRM_DECIDED", "This request is no longer waiting.");
    return row;
  }

  async function confirm(
    clicker: Clicker,
    id: string,
    { proof, labRun }: ConfirmAiActionRequest = {},
  ): Promise<AiAction> {
    const row = await waitingRow(clicker, id);
    if (!(await platformSettings.allowsAiApps()))
      throw new AppError(
        403,
        "AI_APPS_OFF",
        "Connected AI apps are turned off.",
      );
    if ((await connections.accountState(clicker.id)).state !== "ok")
      throw new AppError(
        403,
        "AI_APPS_NOT_STAFF",
        "Connected apps are for staff.",
      );
    if (row.proof_asked) {
      if (!proof)
        throw new AppError(
          400,
          "PROOF_NEEDED",
          "Confirm with your passkey or a code from your authenticator app.",
        );
      await checkProof(
        { userId: clicker.id, sessionId: clicker.sessionId },
        proof,
      );
    }

    const actor = actorOf(clicker, row);
    let ready;
    try {
      ready = await prepare(row, actor, labRun);
      if (ready.changed)
        throw refuse(
          "CONFIRM_CHANGED",
          "This changed after your chat asked. Ask again.",
        );
    } catch (error) {
      if (error instanceof AppError && error.statusCode < 500)
        await repo.moveOn(database, row, {
          state: "failed",
          decidedAt: now(),
          result: { error: error.message },
        });
      throw error;
    }

    checkLabRun(ready.look, labRun);

    // From here on it never runs a second time, whatever happens.
    if (
      !(await repo.moveOn(database, row, {
        state: "running",
        decidedAt: now(),
      }))
    )
      throw refuse("CONFIRM_DECIDED", "This request is no longer waiting.");
    const { answers, error = ready.failureOf(answers) } = await run(
      actor,
      ready.calls,
    );
    const made = (answers.at(-1) as { id?: unknown } | null | undefined)?.id;
    await finish(row.id, {
      state: error === undefined ? "done" : "failed",
      decidedAt: now(),
      result: {
        ...(typeof made === "string" ? { id: made } : {}),
        ...(error === undefined ? {} : { error }),
        undo: ready.undoOf(answers),
      },
    });
    return await reread(clicker, id);
  }

  async function cancel(clicker: Clicker, id: string): Promise<AiAction> {
    const row = await waitingRow(clicker, id);
    if (
      !(await repo.moveOn(database, row, {
        state: "cancelled",
        decidedAt: now(),
      }))
    )
      throw refuse("CONFIRM_DECIDED", "This request is no longer waiting.");
    return await reread(clicker, id);
  }

  async function undo(clicker: Clicker, id: string): Promise<AiAction> {
    const row = await pending.get(clicker, id);
    const until = undoUntil(row);
    if (!until) throw refuse("NOTHING_TO_UNDO", "There is nothing to undo.");
    if (until <= now())
      throw refuse(
        "UNDO_TOO_LATE",
        `Undo works for ${UNDO_MINUTES} minutes. Restore it in ProCodrr.`,
      );
    if (
      !(await repo.moveOn(database, row, {
        state: "running",
        decidedAt: now(),
      }))
    )
      throw refuse("NOTHING_TO_UNDO", "There is nothing to undo.");
    const { error } = await run(
      actorOf(clicker, row),
      row.result!.undo as Call[],
    );
    await finish(
      row.id,
      error === undefined
        ? { state: "undone", result: row.result! }
        : {
            state: row.state,
            decidedAt: row.decided_at!,
            result: { ...row.result, error },
          },
    );
    if (error !== undefined) throw refuse("UNDO_FAILED", error);
    return await reread(clicker, id);
  }

  return { list, detail, confirm, cancel, undo };
}

export type ConfirmService = ReturnType<typeof createConfirmService>;
