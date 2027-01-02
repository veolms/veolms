/**
 * Whose code a watermarked video's address (or the watermark found in a copy)
 * carries. Reads only.
 *
 *   pnpm --filter @veolms/api video:learner-code <code>
 */
/* eslint-disable no-console -- an operator CLI: the terminal is its output */
import { createDatabase } from "@veolms/database";
import { config } from "../config.ts";
import { learnerCode } from "../modules/media/learner-code.ts";

const code = process.argv[2]?.trim();
if (!code) {
  console.error("Usage: video:learner-code <code>");
  process.exit(1);
}

const database = createDatabase(config.DATABASE_URL);
try {
  const users = await database.selectFrom("users").select("id").execute();
  // Addresses made before the code carried the account id itself.
  const found = users.find(({ id }) => id === code || learnerCode(id) === code);
  if (found) {
    console.log(`User ID: ${found.id}`);
  } else {
    console.error(
      "No account has this code: a guest's, a deleted account's, or one made with an earlier SESSION_SECRET.",
    );
    process.exitCode = 1;
  }
} finally {
  await database.destroy();
}
