import type { DatabaseExecutor } from "@veolms/database";
import { readContent } from "../shared/coding.presenters.ts";
import { hasTests } from "../shared/coding.suite.ts";
import { buildCheckInput } from "./check-input.ts";
import { inProcessRunner } from "./in-process-runner.ts";
import type { CodeCheckRunner } from "./check-runner.ts";

/** One line per published node/function lab version: its solution must pass, its starter must fail. */
export async function parityLines(
  database: DatabaseExecutor,
  runner: CodeCheckRunner = inProcessRunner,
): Promise<string[]> {
  const rows = await database
    .selectFrom("coding_exercise_versions as v")
    .innerJoin("coding_exercises as e", "e.id", "v.exercise_id")
    .selectAll("v")
    .select(["e.title", "e.kind"])
    .where("v.published_at", "is not", null)
    .where("e.deleted_at", "is", null)
    .where("e.kind", "in", ["node", "function"])
    .orderBy("e.title")
    .orderBy("v.version_number")
    .execute();
  const lines: string[] = [];
  for (const row of rows) {
    const kind = row.kind as "node" | "function";
    const content = readContent(row);
    const label = `${row.title} (${row.exercise_id} v${row.version_number})`;
    let verdict: string;
    // An empty suite fails nothing, so its starter would look like it passes.
    if (!hasTests(content.tests)) {
      lines.push(`- ${label}: no tests`);
      continue;
    }
    try {
      const solution = await runner.check(
        buildCheckInput(kind, content, content.solutionFiles),
        [],
      );
      const starter = await runner.check(
        buildCheckInput(kind, content, content.starterFiles),
        [],
      );
      verdict =
        solution.failedTestIds.length > 0
          ? `solution fails: ${solution.failedTestIds.join(", ")}`
          : starter.failedTestIds.length === 0
            ? "starter passes"
            : "ok";
    } catch (error) {
      verdict = `could not run: ${error instanceof Error ? error.message : String(error)}`;
    }
    lines.push(`- ${label}: ${verdict}`);
  }
  return lines;
}
