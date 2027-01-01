import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";
import * as repo from "./challenge.repository.ts";

/**
 * What the ranking reads of solved challenge problems. Facts only, no point
 * amounts: the ranking pays with its own rules.
 */
export function createCodingRewardSource({
  database,
}: {
  database: Kysely<Database>;
}) {
  return {
    async listFirstPasses(
      options: Parameters<typeof repo.listSolvesForRewards>[1],
      executor: DatabaseExecutor = database,
    ) {
      const rows = await repo.listSolvesForRewards(executor, options);
      return rows.map((row) => ({
        userId: row.user_id,
        assignmentId: row.assignment_id,
        submissionId: row.submission_id,
        receivedAt: row.earned_at.toISOString(),
        updatedAt: row.updatedAt,
        difficulty: row.difficulty,
        type: row.problem_type,
        optimised: row.optimised,
        zeroReason: row.zero_reason as string | null,
      }));
    },
  };
}

export type CodingRewardSource = ReturnType<typeof createCodingRewardSource>;
