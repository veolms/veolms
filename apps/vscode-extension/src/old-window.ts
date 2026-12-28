import * as vscode from "vscode";

import { FLAVOUR, id } from "./flavour.ts";

const RELOAD = "Reload window";
const reload = "workbench.action.reloadWindow";

/**
 * After an update, VS Code's "Restart Extensions" starts the new code but keeps the old version's
 * views until the window reloads. There the labs list cannot be drawn, so its place says what to press.
 * shortcut: knows a window from before 0.2.0 by the view that came with 0.2.0; look for the newest
 * view instead when a later version adds or changes one.
 */
export async function finishUpdate(
  subscriptions: vscode.Disposable[],
): Promise<void> {
  const known = await vscode.commands.getCommands(true);
  if (known.includes(`${id("room")}.focus`)) {
    // The small views "Increase Current View Size" is pressed on (see lab-width.ts). They show nothing.
    for (const view of ["room", "listRoom"])
      // 0.2.0 has no listRoom: until the window reloads, its labs list can be left too narrow.
      if (known.includes(`${id(view)}.focus`))
        subscriptions.push(
          vscode.window.registerTreeDataProvider<vscode.TreeItem>(id(view), {
            getChildren: () => [],
            getTreeItem: (item) => item,
          }),
        );
    return;
  }
  const text = `${FLAVOUR.displayName} was updated. Reload this window once to see your labs.`;
  const row = new vscode.TreeItem(RELOAD);
  row.iconPath = new vscode.ThemeIcon("refresh");
  row.command = { command: reload, title: RELOAD };
  const list = vscode.window.createTreeView<vscode.TreeItem>(id("courses"), {
    treeDataProvider: {
      getChildren: (item) => (item ? [] : [row]),
      getTreeItem: (item) => item,
    },
  });
  list.message = text;
  subscriptions.push(list);
  if ((await vscode.window.showInformationMessage(text, RELOAD)) === RELOAD)
    await vscode.commands.executeCommand(reload);
}
