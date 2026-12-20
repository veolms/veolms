import * as vscode from "vscode";

import { FLAVOUR, id } from "./flavour.ts";
import type { PanelIcon, PanelView } from "./panel.ts";

/** The one panel: a webview beside the active editor, kept alive while hidden. */
export function createWebviewView(extensionUri: vscode.Uri): PanelView {
  const tile = (icon: PanelIcon, theme: "light" | "dark") =>
    vscode.Uri.joinPath(extensionUri, "media", "tiles", `${icon}-${theme}.svg`);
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
    show(html, title, icon?: PanelIcon) {
      panel.title = title;
      // The part's tile in the tab (the webview itself loads nothing local).
      panel.iconPath = icon
        ? {
            light: tile(icon, "light"),
            dark: tile(icon, "dark"),
          }
        : undefined;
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
