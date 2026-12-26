import { normalize } from "node:path";

import type * as vscode from "vscode";

// Focus mode is gone. This only puts back the layout of someone who updated while it was on.

export interface FocusDeps {
  commands: Pick<typeof vscode.commands, "executeCommand">;
  state: vscode.Memento;
  tabs: { show(paths: string[], active?: string): Promise<void> };
  /** The learner's own (user-level) workbench.activityBar.location. */
  activityBar: { set(value: unknown): Promise<void> };
  /** The workspace folders of this window. */
  folders(): string[];
}

const KEY = "focus:saved";

interface Saved {
  openTabs: string[];
  activeTab?: string;
  sideBarVisible: boolean;
  /** The setting as the learner had it; undefined means they never set it. */
  activityBarSetting?: unknown;
  folders: string[];
}

/** One spelling of a path, for comparing: case-insensitive where the disk is. */
export function normPath(p: string, platform = process.platform): string {
  const n = normalize(p);
  return platform === "win32" || platform === "darwin" ? n.toLowerCase() : n;
}

/** The editor group that has this file in a tab, in front or behind: shown there, it is not opened twice. */
export function columnOf<Column>(
  file: string,
  groups: readonly {
    viewColumn: Column;
    tabs: readonly { input: unknown }[];
  }[],
): Column | undefined {
  const wanted = normPath(file);
  return groups.find((g) =>
    g.tabs.some((t) => {
      // A compare has no single `uri`, and a git: copy has the file's path.
      const uri = (
        t.input as { uri?: { scheme: string; fsPath: string } } | undefined
      )?.uri;
      return uri?.scheme === "file" && normPath(uri.fsPath) === wanted;
    }),
  )?.viewColumn;
}

/** VS Code closed in focus mode. The setting is user-wide, so it always goes back; tabs only in the window that saved them. */
export async function restoreFocusLeftOver(deps: FocusDeps): Promise<void> {
  const saved = deps.state.get<Saved>(KEY);
  if (!saved) return;
  const run = (command: string) =>
    Promise.resolve(deps.commands.executeCommand(command));
  const mine = deps.folders().map((f) => normPath(f));
  const sameWindow =
    saved.folders.length === mine.length &&
    saved.folders.every((f) => mine.includes(normPath(f)));
  // Whatever fails, the setting is first; the record stays only until the setting is back.
  let failure: unknown;
  let back = false;
  try {
    try {
      await deps.activityBar.set(saved.activityBarSetting);
      back = true;
    } catch (error) {
      failure = error;
    }
    if (sameWindow) {
      // One tab that cannot be reopened skips only itself.
      const reopen = async (path: string, active?: string) => {
        try {
          await deps.tabs.show([path], active);
        } catch {
          /* skipped */
        }
      };
      for (const path of saved.openTabs)
        if (path !== saved.activeTab) await reopen(path);
      if (saved.activeTab) await reopen(saved.activeTab, saved.activeTab);
      if (saved.sideBarVisible) await run("workbench.action.focusSideBar");
      await run("workbench.action.focusActiveEditorGroup");
    }
  } catch (error) {
    failure ??= error;
  } finally {
    // This window's tabs are not opened a second time.
    const retry: Saved = sameWindow
      ? {
          ...saved,
          openTabs: [],
          activeTab: undefined,
          sideBarVisible: false,
        }
      : saved;
    await deps.state.update(KEY, back ? undefined : retry);
  }
  if (failure) throw failure;
}
