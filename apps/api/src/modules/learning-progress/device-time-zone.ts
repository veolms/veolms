import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import { resolveSupportedTimeZone } from "../../lib/time-zone.ts";
import * as learningProgressRepository from "./learning-progress.repository.ts";

/**
 * A learner who has never saved settings gets the zone their device reports,
 * so their learning days are their own calendar days rather than UTC ones.
 * Never overrides a saved zone, and never fails the request it is part of:
 * an id that cannot be used is simply skipped.
 */
export function createDeviceTimeZone(database: Kysely<Database>) {
  // Learners known to have a settings row, so it is not looked up every
  // time. Per process; a miss only costs one indexed read.
  const known = new Set<string>();

  function remember(userId: string) {
    if (known.size >= 20_000) known.clear();
    known.add(userId);
  }

  return {
    remember,
    async seed(
      userId: string,
      deviceTimeZone: string | undefined,
      /** How the write is committed; as usual unless told otherwise. */
      commit: <T>(
        work: (executor: DatabaseExecutor) => Promise<T>,
      ) => Promise<T> = (work) => work(database),
    ) {
      if (!deviceTimeZone || known.has(userId)) return;
      try {
        const existing =
          await learningProgressRepository.findUserLearningSettings(
            database,
            userId,
          );
        if (!existing) {
          const timeZone = await resolveSupportedTimeZone(
            database,
            deviceTimeZone,
          );
          if (!timeZone) return;
          await commit((executor) =>
            learningProgressRepository.seedUserTimeZone(
              executor,
              userId,
              timeZone,
            ),
          );
        }
        remember(userId);
      } catch {
        // Best-effort; the next request tries again.
      }
    },
  };
}
