import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { CheckTerminal } from "./check-terminal.ts";
import type { NodeCheck } from "./lab-run.ts";
import type { QuestionCode } from "./quiz-model.ts";
import { PROGRAM_MS, freePort } from "./run-check.ts";

export interface QuizRunDeps {
  terminal: Pick<CheckTerminal, "show" | "clear" | "runProgram">;
  /** The extension's global storage: "Run this code" files go under it, never into the learner's workspace. */
  storageRoot: string;
  nodeFor(file: string): Promise<NodeCheck>;
  /** No Node.js here can run it: say so (and offer the download). */
  nodeProblem(check: Extract<NodeCheck, { ok: false }>): Promise<void>;
  port?(): Promise<number>;
}

/** The quiz's id and the file name are both put on disk: only plain ones are. */
const FOLDER = /^[\w-]+$/;
const FILE = /^Question \d+\.\w+$/;

/**
 * Runs a question's code as `<storage>/quiz-run/<quiz>/Question 1.js` in our
 * terminal. The terminal is shown first: the learner pressed Run to see the output.
 */
export async function runQuizCode(
  deps: QuizRunDeps,
  quizId: string,
  code: QuestionCode,
  file: string,
  signal: AbortSignal,
): Promise<void> {
  if (!FOLDER.test(quizId) || !FILE.test(file)) return;
  deps.terminal.show();
  const folder = join(deps.storageRoot, "quiz-run", quizId);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, file), code.code, "utf8");
  const node = await deps.nodeFor(file);
  if (!node.ok) return deps.nodeProblem(node);
  deps.terminal.clear();
  await deps.terminal.runProgram({
    node: node.node,
    folder,
    entry: file,
    port: await (deps.port ?? freePort)(),
    waitMs: PROGRAM_MS,
    signal,
  });
}
