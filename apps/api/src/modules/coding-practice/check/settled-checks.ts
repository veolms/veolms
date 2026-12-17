import type { CodingCheckedEvent } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";

import { listCheckedSince } from "../shared/coding.repository.ts";

/** The lab checks these learners had finished since `since`, as stream events. */
export async function settledChecksSince(
  database: DatabaseExecutor,
  userIds: string[],
  since: Date,
): Promise<{ userId: string; event: CodingCheckedEvent }[]> {
  const rows = await listCheckedSince(database, { userIds, since });
  return rows.map((row) => ({
    userId: row.user_id,
    event: {
      assignmentId: row.assignment_id,
      submissionId: row.id,
      attemptId: row.attempt_id,
    },
  }));
}
