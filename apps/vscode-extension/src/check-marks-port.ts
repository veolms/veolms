import * as vscode from "vscode";

import type { MarksPort } from "./check-marks.ts";
import { FLAVOUR, id } from "./flavour.ts";

/** The real editor side of check-marks: a Testing view controller; VS Code draws the failure note itself. */
export function createMarksPort(
  /** The checks that were picked; undefined for all of them. */
  runCheck: (picked?: string[]) => void,
): MarksPort & {
  dispose(): void;
} {
  const controller = vscode.tests.createTestController(
    id("checks"),
    `${FLAVOUR.displayName} checks`,
  );
  controller.createRunProfile(
    "Run",
    vscode.TestRunProfileKind.Run,
    ({ include }) =>
      runCheck(
        include && include.length < controller.items.size
          ? include.map((item) => item.id)
          : undefined,
      ),
    true,
  );
  return {
    items(items) {
      controller.items.replace(
        items.map((i) => {
          const item = controller.createTestItem(
            i.id,
            i.label,
            vscode.Uri.file(i.file),
          );
          item.range = new vscode.Range(i.line, 0, i.line, 0);
          return item;
        }),
      );
    },
    finish(outcomes) {
      const run = controller.createTestRun(
        new vscode.TestRunRequest(),
        undefined,
        false,
      );
      for (const o of outcomes) {
        const item = controller.items.get(o.id);
        if (!item) continue;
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
    dispose() {
      controller.dispose();
    },
  };
}
