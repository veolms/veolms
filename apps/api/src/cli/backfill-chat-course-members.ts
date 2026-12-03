/* eslint-disable no-console -- an operator CLI: the terminal is its output */
/**
 * Makes every learner with live access to a course a member of its chat
 * group, for groups made before members followed access. Prints, per group:
 * enrolled / already members / to add (and members who no longer hold the
 * course, which it leaves alone). Writes nothing unless given --apply.
 *
 *   pnpm --filter @veolms/api chat:backfill-course-members
 *   pnpm --filter @veolms/api chat:backfill-course-members --apply
 *
 * Idempotent: existing member rows are never changed, so running it twice
 * adds nothing the second time. New members start with nothing unread and
 * appear in group info and the chat list at once (no restart needed).
 */
import { createDatabase } from "@veolms/database";

import { config } from "../config.ts";
import {
  addMissingCourseMembers,
  listCourseMembersGaps,
} from "../modules/chat/shared/course-members-backfill.ts";

const apply = process.argv.includes("--apply");
const database = createDatabase(config.DATABASE_URL);

function table(rows: Awaited<ReturnType<typeof listCourseMembersGaps>>) {
  console.log(
    `${"Course".padEnd(52)} ${"enrolled".padStart(8)} ${"members".padStart(8)} ${"to add".padStart(7)} ${"no access".padStart(9)}`,
  );
  for (const row of rows) {
    console.log(
      `${row.courseTitle.slice(0, 52).padEnd(52)} ${String(row.enrolled).padStart(8)} ${String(row.alreadyMembers).padStart(8)} ${String(row.toAdd).padStart(7)} ${String(row.membersWithoutAccess).padStart(9)}`,
    );
  }
  const total = rows.reduce((sum, row) => sum + row.toAdd, 0);
  console.log(
    `${rows.length} course group${rows.length === 1 ? "" : "s"}; ${total} learner${total === 1 ? "" : "s"} missing.`,
  );
  return total;
}

try {
  const gaps = await listCourseMembersGaps(database);
  const missing = table(gaps);
  if (!apply) {
    console.log("Dry run: nothing written. Add --apply to add them.");
  } else if (missing === 0) {
    console.log("Nothing to add.");
  } else {
    const added = await database
      .transaction()
      .execute((trx) => addMissingCourseMembers(trx));
    const total = [...added.values()].reduce((sum, n) => sum + n, 0);
    console.log(`Added ${total} member${total === 1 ? "" : "s"}.`);
    table(await listCourseMembersGaps(database));
  }
} finally {
  await database.destroy();
}
