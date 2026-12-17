import * as vscode from "vscode";

import { keyOf, type MarksPort } from "./check-marks.ts";
import { FLAVOUR, id } from "./flavour.ts";

/** The real editor side of check-marks: a Testing view controller and line decorations. */
export function createMarksPort(runCheck: () => void): MarksPort & {
  dispose(): void;
} {
  const controller = vscode.tests.createTestController(
    id("checks"),
    `${FLAVOUR.displayName} checks`,
  );
  controller.createRunProfile(
    "Run & check",
    vscode.TestRunProfileKind.Run,
    runCheck,
    true,
  );
  const type = vscode.window.createTextEditorDecorationType({});
  const marks = new Map<string, vscode.DecorationOptions[]>();
  const paint = (editor: vscode.TextEditor) =>
    editor.setDecorations(
      type,
      marks.get(keyOf(editor.document.uri.fsPath)) ?? [],
    );
  const watch = vscode.window.onDidChangeVisibleTextEditors((editors) =>
    editors.forEach(paint),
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
        if (o.passed) run.passed(item);
        else {
          const message = new vscode.TestMessage(o.text ?? "");
          message.expectedOutput = o.expected;
          message.actualOutput = o.actual;
          message.location = new vscode.Location(
            vscode.Uri.file(o.file),
            new vscode.Position(o.line, 0),
          );
          run.failed(item, message);
        }
      }
      run.end();
    },
    decorate(path, list) {
      const file = keyOf(path);
      if (list.length === 0) marks.delete(file);
      else
        marks.set(
          file,
          list.map(({ line, text }) => ({
            range: new vscode.Range(line, 0, line, 0),
            renderOptions: {
              after: {
                contentText: text,
                margin: "0 0 0 2em",
                color: new vscode.ThemeColor(
                  "testing.message.error.decorationForeground",
                ),
              },
            },
          })),
        );
      vscode.window.visibleTextEditors.forEach(paint);
    },
    dispose() {
      watch.dispose();
      type.dispose();
      controller.dispose();
    },
  };
}
