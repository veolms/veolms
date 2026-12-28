import * as vscode from "vscode";

import type { MarksPort } from "./check-marks.ts";
import { FLAVOUR, id } from "./flavour.ts";

/** The real editor side of check-marks: a Testing view controller; VS Code draws the failure note itself. */
export function createMarksPort(
  /** The checks that were picked; undefined for all of them. Settles when they have run, or could not. */
  runCheck: (
    picked: string[] | undefined,
    /** The stop button was pressed, maybe before the checks began. */
    stop: AbortSignal,
  ) => Promise<unknown>,
  /** The stop button of the Testing view. */
  halt: () => void,
): MarksPort & {
  dispose(): void;
} {
  const controller = vscode.tests.createTestController(
    id("checks"),
    `${FLAVOUR.displayName} checks`,
  );
  // VS Code keeps marks by the item's id, and its "Rerun" buttons find a check by it. So a check
  // keeps its id, two labs with the same check do not share one, and another learner gets new ones.
  let lab = "";
  let learner = 0;
  const itemId = (check: string) => `${learner}|${lab}|${check}`;
  const checkId = (item: vscode.TestItem) => item.id.slice(itemId("").length);
  /** The run a press here started: open until its results are in. */
  let open: vscode.TestRun | undefined;
  const newRun = (request: vscode.TestRunRequest) =>
    controller.createTestRun(request, undefined, false);
  controller.createRunProfile(
    "Run",
    vscode.TestRunProfileKind.Run,
    async (request, stop) => {
      // Up before anything else, so the press shows at once.
      const run = newRun(request);
      open?.end();
      open = run;
      const items: vscode.TestItem[] = [];
      controller.items.forEach((item) => {
        if (request.include?.includes(item) ?? true) items.push(item);
      });
      for (const item of items) run.started(item);
      const over = () => {
        if (open !== run) return;
        open = undefined;
        run.end();
      };
      const stopping = new AbortController();
      const stopped = stop.onCancellationRequested(() => {
        stopping.abort();
        halt();
        over();
      });
      try {
        // No list means the button above it: the whole lab.
        await runCheck(request.include && items.map(checkId), stopping.signal);
      } finally {
        stopped.dispose();
        // Nothing came of it: the lab's page or the terminal says why.
        over();
      }
    },
    true,
  );
  return {
    items(items, folder) {
      lab = folder;
      controller.items.replace(
        items.map((i) => {
          const item = controller.createTestItem(
            itemId(i.id),
            i.label,
            vscode.Uri.file(i.file),
          );
          item.range = new vscode.Range(i.line, 0, i.line, 0);
          return item;
        }),
      );
    },
    finish(outcomes) {
      const run = open ?? newRun(new vscode.TestRunRequest());
      open = undefined;
      for (const o of outcomes) {
        const item = controller.items.get(itemId(o.id));
        if (!item) continue;
        // Empty, not undefined: VS Code would keep the old words.
        item.description = "";
        // What VS Code's Test Results tab shows for this check.
        run.appendOutput(
          `${o.passed ? "\x1b[32m✓\x1b[0m" : "\x1b[31m✗\x1b[0m"} ${item.label}\n${o.passed ? "" : `\n${o.text ?? ""}\n`}\n`.replace(
            /\n/g,
            "\r\n",
          ),
          undefined,
          item,
        );
        if (o.passed) run.passed(item);
        else {
          const message = new vscode.TestMessage(o.text ?? "");
          // Text only: with expected/actual set, VS Code's line note reads "undefined != 5".
          run.failed(item, message);
        }
      }
      run.end();
    },
    outdated(ids) {
      const items = ids.flatMap((i) => controller.items.get(itemId(i)) ?? []);
      for (const item of items) item.description = "old result";
      controller.invalidateTestResults(items);
    },
    clear() {
      learner++;
      controller.items.replace([]);
    },
    dispose() {
      controller.dispose();
    },
  };
}
