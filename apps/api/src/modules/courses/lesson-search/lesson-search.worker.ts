import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import type { AppServices } from "../../../services/index.ts";
import {
  readText,
  TRANSCRIPT_MAX_BYTES,
} from "../../veo-ai/context/lecture-context.ts";
import { vttToLines } from "../../veo-ai/context/transcript.ts";
import { cutIntoPieces } from "./lesson-pieces.ts";
import * as repo from "./lesson-search.repository.ts";

const POLL_MS = 60_000;
/** A track whose file is missing, or whose reading broke off, waits this long. */
const RETRY_MS = 10 * 60_000;

interface WorkerInput {
  database: Kysely<Database>;
  services: Pick<AppServices, "storage">;
  logger: Pick<FastifyBaseLogger, "warn" | "error">;
}

/**
 * Reads every subtitle file that was not read yet, one at a time. Tracks are
 * found by their file's address alone, so it does not matter who published
 * one (a script, the API) or when.
 */
export async function readNewSubtitles(
  { database, services, logger }: WorkerInput,
  stopping: () => boolean = () => false,
): Promise<void> {
  const missing: string[] = [];
  while (!stopping()) {
    const now = new Date();
    const track = await repo.claimUnreadSubtitle(
      database,
      now,
      new Date(now.getTime() + RETRY_MS),
    );
    if (!track) break;
    try {
      const vtt = await readText(
        services.storage,
        track.storage_key,
        TRANSCRIPT_MAX_BYTES,
      );
      if (vtt === null) {
        missing.push(track.id);
        continue;
      }
      const pieces = cutIntoPieces(vttToLines(vtt));
      await database.transaction().execute(async (transaction) => {
        const current = await repo.lockSubtitle(transaction, track.id);
        if (!current) return;
        await repo.replacePieces(
          transaction,
          current.id,
          track.storage_key,
          pieces.map((piece) => ({
            lesson_id: current.lesson_id,
            media_asset_id: current.media_asset_id,
            subtitle_id: current.id,
            language: current.language,
            source: "speech" as const,
            start_seconds: piece.start,
            end_seconds: piece.end,
            body: piece.body,
            words: piece.words,
          })),
        );
      });
    } catch (error) {
      // It is tried again later; the other lessons go on now.
      logger.error(
        { err: error, subtitle: track.id, lesson: track.lesson_id },
        "lesson search: a subtitle file could not be read",
      );
    }
  }
  if (missing.length > 0)
    logger.warn(
      { count: missing.length, subtitles: missing.slice(0, 5) },
      "lesson search: subtitle files are missing or too large",
    );
}

/** Any API server may run it: a track is claimed by one of them at a time. */
export function startLessonSearchWorker(input: WorkerInput) {
  let stopping = false;
  let running: Promise<void> | null = null;

  const tick = () => {
    if (stopping || running) return;
    running = readNewSubtitles(input, () => stopping)
      .catch((error: unknown) => {
        input.logger.error({ err: error }, "lesson search worker failed");
      })
      .finally(() => {
        running = null;
      });
  };

  const timer = setInterval(tick, POLL_MS);
  timer.unref?.();

  return async () => {
    stopping = true;
    clearInterval(timer);
    await running;
  };
}
