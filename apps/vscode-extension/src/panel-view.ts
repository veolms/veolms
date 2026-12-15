import * as vscode from "vscode";

import { FLAVOUR, id } from "./flavour.ts";
import type { PanelView } from "./panel.ts";

/** The one panel: a webview beside the active editor, kept alive while hidden. */
export function createWebviewView(): PanelView {
  const panel = vscode.window.createWebviewPanel(
    id("panel"),
    FLAVOUR.displayName,
    { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      // The page is the site's and loads nothing from this computer.
      localResourceRoots: [],
    },
  );
  return {
    show(html, title) {
      panel.title = title;
      panel.webview.html = html;
      // No column given: a panel the learner moved stays where they put it.
      panel.reveal();
    },
    post: (message) => void panel.webview.postMessage(message),
    onMessage: (listener) =>
      void panel.webview.onDidReceiveMessage((message: unknown) =>
        listener(message),
      ),
    onDidDispose: (listener) => void panel.onDidDispose(listener),
  };
}
