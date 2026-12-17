import { onEditorTheme, type EditorTheme } from "@veolms/webview-bridge";
import { useEffect } from "react";

import { useEmbedMode } from "./embedMode";

/** Only plain colours, lengths and font lists get through: no `;`, `{}` or `url(`. */
const SAFE_VALUE = /^[#\w\s(),.%"'-]+$/;
const isSafe = (value: string) =>
  value.length <= 200 && SAFE_VALUE.test(value) && !/url\s*\(/i.test(value);

/** Which of the page's colour variables take which VS Code variable. */
const MAP: Record<string, string[]> = {
  "--vscode-editor-background": [
    "--canvas",
    "--surface",
    "--app-shell",
    "--main-surface",
    "--header",
  ],
  "--vscode-sideBar-background": [
    "--surface-strong",
    "--card-surface",
    "--card-surface-soft",
    "--card-surface-raised",
  ],
  "--vscode-list-hoverBackground": ["--hover", "--card-surface-hover"],
  "--vscode-list-activeSelectionBackground": ["--selected", "--accent-soft"],
  "--vscode-textCodeBlock-background": ["--track"],
  "--vscode-foreground": ["--text"],
  "--vscode-descriptionForeground": ["--text-secondary", "--muted"],
  "--vscode-widget-border": ["--border"],
  "--vscode-panel-border": ["--border-strong"],
  "--vscode-button-background": ["--button-primary"],
  "--vscode-button-hoverBackground": [
    "--button-primary-hover",
    "--accent-hover",
  ],
  "--vscode-button-foreground": ["--on-button-primary", "--on-accent"],
  "--vscode-focusBorder": ["--accent", "--accent-border"],
  "--vscode-testing-iconPassed": ["--success", "--code-pass"],
  "--vscode-testing-iconFailed": ["--danger"],
  "--vscode-font-family": ["--app-font-family"],
};

function apply({ kind, vars }: EditorTheme) {
  const root = document.documentElement;
  // High Contrast buttons are only an outline: the page keeps its own filled ones.
  const contrast = kind === "hc" || kind === "hc-light";
  for (const [from, targets] of Object.entries(MAP)) {
    const value = vars[from];
    const use =
      value !== undefined &&
      isSafe(value) &&
      !(contrast && from.startsWith("--vscode-button-"));
    // A theme without this colour must not keep the last theme's.
    for (const target of targets)
      if (use) root.style.setProperty(target, value);
      else root.style.removeProperty(target);
  }
  const light = kind === "light" || kind === "hc-light";
  root.dataset.theme = light ? "light" : "dark";
  root.style.colorScheme = light ? "light" : "dark";
}

/**
 * In the editor's panel, the page wears the learner's VS Code colours: the
 * panel sends them as a `theme` message and they replace the page's own
 * palette. Draws nothing, and does nothing outside the panel.
 */
export function EditorTheme() {
  const embedded = useEmbedMode();
  useEffect(() => (embedded ? onEditorTheme(apply) : undefined), [embedded]);
  return null;
}
