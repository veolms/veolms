/**
 * Whose code a watermarked video's address (or the watermark found in a copy)
 * carries. Takes the whole address, or the code alone. Reads only.
 *
 *   pnpm --filter @veolms/api video:learner-code "<address or code>"
 */
/* eslint-disable no-console -- an operator CLI: the terminal is its output */
import { createDatabase } from "@veolms/database";
import { config } from "../config.ts";
import { learnerCode } from "../modules/media/learner-code.ts";

const given = process.argv[2]?.trim();
if (!given) {
  console.error('Usage: video:learner-code "<address or code>"');
  process.exit(1);
}
// An address holds the code once more encoded, among its other parts.
const codes = new Set(
  given
    .split(/[./?&=]/u)
    .flatMap((part) => [part, Buffer.from(part, "base64url").toString("utf8")]),
);

const database = createDatabase(config.DATABASE_URL);
try {
  const users = await database.selectFrom("users").select("id").execute();
  // Addresses made before the code carried the account id itself.
  const found = users.find(
    ({ id }) => codes.has(id) || codes.has(learnerCode(id)),
  );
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
