/* eslint-disable no-console -- an operator CLI: the terminal is its output */
/**
 * Before the website's lab check moves to Lambda: runs every published node
 * and function lab through the in-process checker, with its solution (must
 * pass every test) and its starter (must fail at least one), and writes one
 * line per lab to reports/code-check-parity-<date>.md. It only reports: the
 * exit code is 0.
 *
 *   DATABASE_URL=postgresql://... pnpm --filter @veolms/api code-check:parity
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createDatabase } from "@veolms/database";
import { parityLines } from "../modules/coding-practice/check/check-parity.ts";

const url = process.env["DATABASE_URL"];
if (!url) {
  console.error("Set DATABASE_URL.");
  process.exit(0);
}
const database = createDatabase(url);
try {
  const lines = await parityLines(database);
  const date = new Date().toISOString().slice(0, 10);
  const file = path.resolve(
    import.meta.dirname,
    `../../../../reports/code-check-parity-${date}.md`,
  );
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    `# Lab check parity, ${date}\n\n${lines.join("\n") || "No published node or function labs."}\n`,
  );
  console.log(lines.join("\n") || "No published node or function labs.");
  console.log(`Written to ${file}`);
} finally {
  await database.destroy();
}
