import * as vscode from "vscode";

import type { MarksPort } from "./check-marks.ts";
import { FLAVOUR, id } from "./flavour.ts";

const OLD = "old result";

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
  // Not from 0: VS Code brings old marks back after a restart, by their id.
  let learner = Date.now();
  let ran = false;
  const itemId = (check: string) => `${learner}|${lab}|${check}`;
  const checkId = (item: vscode.TestItem) => item.id.slice(itemId("").length);
  /** The run a press here started: open until its results are in. */
  let open: { run: vscode.TestRun; over(): void } | undefined;
  const newRun = (request: vscode.TestRunRequest) => {
    ran = true;
    return controller.createTestRun(request, undefined, false);
  };
  controller.createRunProfile(
    "Run",
    vscode.TestRunProfileKind.Run,
    async (request, stop) => {
      // The newest press counts: an older run must not write into this one.
      if (open || !request.include) halt();
      open?.over();
      // Up before anything else, so the press shows at once.
      const run = newRun(request);
      const items: vscode.TestItem[] = [];
      controller.items.forEach((item) => {
        if (request.include?.includes(item) ?? true) items.push(item);
      });
      for (const item of items) run.started(item);
      const stopping = new AbortController();
      // VS Code shows it as running until this settles: at its results or at Stop, not when all is sent.
      await new Promise<void>((settle) => {
        const mine = {
          run,
          over() {
            if (open === mine) open = undefined;
            // One that a newer press replaced must not start later.
            stopping.abort();
            run.end();
            settle();
          },
        };
        open = mine;
        stop.onCancellationRequested(() => {
          stopping.abort();
          halt();
          mine.over();
        });
        // No list means the button above it: the whole lab. Nothing came of it: the lab's page or the terminal says why.
        runCheck(request.include && items.map(checkId), stopping.signal).then(
          mine.over,
          mine.over,
        );
      });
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
          if (i.old) item.description = OLD;
          return item;
        }),
      );
    },
    finish(outcomes) {
      const run = open?.run ?? newRun(new vscode.TestRunRequest());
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
      if (open) open.over();
      else run.end();
    },
    outdated(ids) {
      const items = ids.flatMap((i) => controller.items.get(itemId(i)) ?? []);
      for (const item of items) item.description = OLD;
      controller.invalidateTestResults(items);
    },
    clear() {
      learner++;
      controller.items.replace([]);
      // The notes beside the code and the Test Results tab are the last learner's too.
      if (ran)
        void vscode.commands
          .executeCommand("testing.clearTestResults")
          .then(undefined, () => {});
      ran = false;
    },
    dispose() {
      controller.dispose();
    },
  };
}
