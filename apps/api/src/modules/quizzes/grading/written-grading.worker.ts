import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";
import { AppError } from "../../../lib/errors.ts";
import type { AppServices } from "../../../services/index.ts";
import * as repo from "../shared/quiz.repository.ts";
import { createWrittenGradingForJobs } from "./written-grading.factory.ts";
import type { WrittenGradingService } from "./written-grading.service.ts";

const POLL_MS = 60_000;
/** A submit this new is still being scored by its own request. */
const SETTLE_MS = 30_000;
/** A server holds an attempt this long while it scores it. */
const LEASE_MS = 2 * 60_000;
const BATCH = 20;
/** After a day of failures the old rule scores the answers. */
const GIVE_UP_MS = 24 * 60 * 60_000;
/** The month's AI budget is used up: look again in an hour. */
const BUDGET_WAIT_MS = 60 * 60_000;
/** AI is off or has no key: no point waiting. */
const NO_AI = new Set(["AI_DISABLED", "AI_NOT_CONFIGURED"]);

/** 1, 2, 4 … minutes after each failure, at most an hour. */
export function retryDelayMs(tries: number) {
  return Math.min(60, 2 ** Math.max(0, tries)) * 60_000;
}

/**
 * One pass: scores the attempts still being checked (a submit whose own
 * scoring timed out or failed, or one the reaper closed). Exported for
 * the flow tests, which run it without a timer.
 */
export async function scoreWaitingAttempts(input: {
  database: Kysely<Database>;
  grading: WrittenGradingService;
  logger?: Pick<FastifyBaseLogger, "error">;
  now?: Date;
}) {
  const { database, grading } = input;
  const now = input.now ?? new Date();
  const claimed = await repo.claimAttemptsToScore(database, {
    now,
    settledBefore: new Date(now.getTime() - SETTLE_MS),
    leaseMs: LEASE_MS,
    limit: BATCH,
  });
  const counts = { scored: 0, rule: 0, deferred: 0 };
  for (const attempt of claimed) {
    const age = now.getTime() - (attempt.submitted_at?.getTime() ?? 0);
    try {
      if (age >= GIVE_UP_MS) {
        await grading.fallbackToRule(attempt.id);
        counts.rule += 1;
        continue;
      }
      await grading.scoreAttempt(attempt.id, { notify: true });
      counts.scored += 1;
    } catch (error) {
      const code = error instanceof AppError ? error.code : null;
      try {
        if (code && NO_AI.has(code)) {
          await grading.fallbackToRule(attempt.id);
          counts.rule += 1;
          continue;
        }
        if (!(error instanceof AppError))
          input.logger?.error(
            { err: error, attempt: attempt.id },
            "written answers: scoring failed",
          );
        await repo.deferAttemptScoring(
          database,
          attempt.id,
          new Date(
            now.getTime() +
              (code === "AI_BUDGET_REACHED"
                ? BUDGET_WAIT_MS
                : retryDelayMs(attempt.grading_tries)),
          ),
        );
        counts.deferred += 1;
      } catch (inner) {
        // The lease runs out and the next pass tries again.
        input.logger?.error(
          { err: inner, attempt: attempt.id },
          "written answers: could not note the failure",
        );
      }
    }
  }
  return counts;
}

/**
 * Scores written quiz answers left waiting, every minute. Any API server
 * may run it: attempts are claimed with a lease, so two servers never
 * score the same one.
 */
export function startWrittenGradingWorker(input: {
  database: Kysely<Database>;
  services: AppServices;
  logger: FastifyBaseLogger;
}) {
  const grading = createWrittenGradingForJobs(input);
  let busy = false;
  let stopping = false;

  async function tick() {
    if (busy || stopping) return;
    busy = true;
    try {
      await scoreWaitingAttempts({
        database: input.database,
        grading,
        logger: input.logger,
      });
    } catch (error) {
      input.logger.error({ err: error }, "written answers worker failed");
    } finally {
      busy = false;
    }
  }

  const timer = setInterval(() => void tick(), POLL_MS);
  timer.unref?.();

  return async () => {
    stopping = true;
    clearInterval(timer);
    for (let wait = 0; busy && wait < 50; wait += 1)
      await new Promise((resolve) => setTimeout(resolve, 100));
  };
}
