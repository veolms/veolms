import { normalize } from "node:path";

import type * as vscode from "vscode";

import { id } from "./flavour.ts";

export interface TabsPort {
  open(): { path: string; dirty: boolean; active: boolean }[];
  close(paths: string[]): Promise<void>;
  /** Closes the answer and attempt compare tabs whose right side is one of these files. */
  closeCompares?(paths: string[]): Promise<void>;
  show(paths: string[], active?: string): Promise<void>;
}

export interface FocusDeps {
  commands: Pick<typeof vscode.commands, "executeCommand">;
  state: vscode.Memento;
  tabs: TabsPort;
  /** The learner's own (user-level) workbench.activityBar.location. */
  activityBar: { saved(): unknown; set(value: unknown): Promise<void> };
  /** The workspace folders of this window. */
  folders(): string[];
  status: { show(): void; hide(): void };
  /** Shows the strip without taking focus from the editor. */
  reveal(): Promise<void>;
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

export function createFocusMode(deps: FocusDeps) {
  /** The files the last entered item showed; only these are closed on a switch. */
  let shownFiles: string[] = [];
  const run = (command: string, ...args: unknown[]) =>
    Promise.resolve(deps.commands.executeCommand(command, ...args));
  const sameWindow = (saved: Saved) => {
    const mine = deps.folders().map((f) => normPath(f));
    return (
      saved.folders.length === mine.length &&
      saved.folders.every((f) => mine.includes(normPath(f)))
    );
  };

  /** Undo focus. Whatever fails, the setting is first, and the record and key always go. */
  async function put(saved: Saved, reopenTabs: boolean): Promise<void> {
    let failure: unknown;
    try {
      // User-wide setting: put back first, in any window.
      try {
        await deps.activityBar.set(saved.activityBarSetting);
      } catch (error) {
        failure = error;
      }
      if (reopenTabs) {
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
        // VS Code cannot report the side bar, so enter closed it only if it was open (always, from our view).
        if (saved.sideBarVisible) await run("workbench.action.focusSideBar");
        await run("workbench.action.focusActiveEditorGroup");
      }
    } catch (error) {
      failure ??= error;
    } finally {
      await deps.state.update(KEY, undefined);
      await run("setContext", id("focus"), false).catch(() => {});
      deps.status.hide();
    }
    if (failure) throw failure;
  }

  const steps = {
    async enter(lab: { folder: string; files: string[] }): Promise<void> {
      const old = deps.state.get<Saved>(KEY);
      if (old && sameWindow(old)) {
        // Already in focus: keep the first layout, close the old item's clean tabs, show the new files.
        const keep = new Set(lab.files.map((f) => normPath(f)));
        const oldFiles = new Set(shownFiles.map((f) => normPath(f)));
        await deps.tabs.close(
          deps.tabs
            .open()
            .filter(
              (t) =>
                !t.dirty &&
                oldFiles.has(normPath(t.path)) &&
                !keep.has(normPath(t.path)),
            )
            .map((t) => t.path),
        );
        await deps.tabs.closeCompares?.(
          shownFiles.filter((f) => !keep.has(normPath(f))),
        );
        // The old lab's tabs are gone: leaving must land on this lab, not reopen the old one.
        const active = old.activeTab && normPath(old.activeTab);
        await deps.state.update(KEY, {
          ...old,
          activeTab:
            active && oldFiles.has(active) && !keep.has(active)
              ? lab.files[0]
              : old.activeTab,
        });
        shownFiles = lab.files;
        await deps.tabs.show(lab.files, lab.files[0]);
        // Another panel tab may be up (Terminal, Problems, the ended quiz's): a lab shows its own. A quiz shows its own.
        if (lab.files.length) await deps.reveal();
        return;
      }
      shownFiles = lab.files;
      const open = deps.tabs.open();
      const now = deps.activityBar.saved();
      const saved: Saved = {
        openTabs: open.map((t) => t.path),
        activeTab: open.find((t) => t.active)?.path,
        sideBarVisible: true,
        // Another window's record: its hidden bar is not the learner's own setting.
        activityBarSetting:
          old && now === "hidden" ? old.activityBarSetting : now,
        folders: deps.folders(),
      };
      await deps.state.update(KEY, saved);
      try {
        // Never closeAllEditors: it prompts on unsaved files. Unsaved and lab tabs stay.
        const keep = new Set(lab.files.map((f) => normPath(f)));
        await deps.tabs.close(
          open
            .filter((t) => !t.dirty && !keep.has(normPath(t.path)))
            .map((t) => t.path),
        );
        await run("workbench.action.closeSidebar");
        await deps.activityBar.set("hidden");
        // The auxiliary bar is closed and not reopened on leave.
        await run("workbench.action.closeAuxiliaryBar");
        await run("setContext", id("focus"), true);
        await deps.reveal();
        deps.status.show();
      } catch (error) {
        await put(saved, true).catch(() => {});
        throw error;
      }
    },

    async leave(): Promise<void> {
      const saved = deps.state.get<Saved>(KEY);
      // Another window's record is not ours to undo.
      // The panel is shown on enter and stays shown on leave.
      if (saved && sameWindow(saved)) await put(saved, true);
    },

    /** VS Code closed in focus mode. The setting is user-wide, so it always goes back; tabs only in the window that saved them. */
    async restoreIfLeftOpen(): Promise<void> {
      const saved = deps.state.get<Saved>(KEY);
      if (saved) await put(saved, sameWindow(saved));
    },
  };

  // One at a time: a leave pressed while entering undoes all of it, not the half done so far.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = (step: () => Promise<void>) => {
    const done = turn.then(step);
    turn = done.catch(() => {});
    return done;
  };
  return {
    enter: (lab: { folder: string; files: string[] }) =>
      inTurn(() => steps.enter(lab)),
    leave: () => inTurn(steps.leave),
    restoreIfLeftOpen: () => inTurn(steps.restoreIfLeftOpen),
  };
}
