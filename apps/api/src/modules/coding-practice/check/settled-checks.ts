import type { CodingCheckedEvent } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";

import { listCheckedSince } from "../shared/coding.repository.ts";

/** The lab checks these learners had ended since `since`, as stream events: every page of them. */
export async function settledChecksSince(
  database: DatabaseExecutor,
  userIds: string[],
  since: Date,
  pageSize = 500,
): Promise<{ userId: string; event: CodingCheckedEvent }[]> {
  const found: { userId: string; event: CodingCheckedEvent }[] = [];
  for (let after: string | undefined; ;) {
    const rows = await listCheckedSince(database, {
      userIds,
      since,
      after,
      limit: pageSize,
    });
    for (const row of rows)
      found.push({
        userId: row.user_id,
        event: {
          assignmentId: row.assignment_id,
          submissionId: row.id,
          attemptId: row.attempt_id,
        },
      });
    if (rows.length < pageSize) return found;
    after = rows.at(-1)!.id;
  }
}
