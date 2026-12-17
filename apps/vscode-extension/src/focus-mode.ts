import type * as vscode from "vscode";

import { id } from "./flavour.ts";

export interface TabsPort {
  open(): { path: string; dirty: boolean; active: boolean }[];
  close(paths: string[]): Promise<void>;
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
  /** Shows our terminal and the strip without taking focus from the editor. */
  reveal(): Promise<void>;
}

const KEY = "focus:saved";

interface Saved {
  openTabs: string[];
  activeTab?: string;
  sideBarVisible: boolean;
  activityBarVisible: boolean;
  /** The setting as the learner had it; undefined means they never set it. */
  activityBarSetting?: unknown;
  panelVisible: boolean;
  folders: string[];
}

export function createFocusMode(deps: FocusDeps) {
  const run = (command: string, ...args: unknown[]) =>
    Promise.resolve(deps.commands.executeCommand(command, ...args));
  const setFocusKey = (on: boolean) => run("setContext", id("focus"), on);

  async function put(saved: Saved): Promise<void> {
    await deps.tabs.show(saved.openTabs, saved.activeTab);
    // VS Code cannot report the side bar, so enter closed it only if it was open (always, from our view).
    if (saved.sideBarVisible) await run("workbench.action.focusSideBar");
    await run("workbench.action.focusActiveEditorGroup");
    await deps.activityBar.set(saved.activityBarSetting);
    await setFocusKey(false);
    deps.status.hide();
    await deps.state.update(KEY, undefined);
  }

  return {
    async enter(lab: { folder: string; files: string[] }): Promise<void> {
      if (deps.state.get<Saved>(KEY)) {
        // Already in focus: keep the first layout, only switch files.
        await deps.tabs.show(lab.files, lab.files[0]);
        return;
      }
      const open = deps.tabs.open();
      const setting = deps.activityBar.saved();
      await deps.state.update(KEY, {
        openTabs: open.map((t) => t.path),
        activeTab: open.find((t) => t.active)?.path,
        sideBarVisible: true,
        activityBarVisible: setting !== "hidden",
        activityBarSetting: setting,
        panelVisible: true,
        folders: deps.folders(),
      } satisfies Saved);
      // Never closeAllEditors: it prompts on unsaved files. Unsaved and lab tabs stay.
      await deps.tabs.close(
        open
          .filter((t) => !t.dirty && !lab.files.includes(t.path))
          .map((t) => t.path),
      );
      await run("workbench.action.closeSidebar");
      await deps.activityBar.set("hidden");
      await run("workbench.action.closeAuxiliaryBar");
      await setFocusKey(true);
      await deps.reveal();
      deps.status.show();
    },

    async leave(): Promise<void> {
      const saved = deps.state.get<Saved>(KEY);
      if (saved) await put(saved);
    },

    /** VS Code closed in focus mode: put the layout back, but only in the window that saved it. */
    async restoreIfLeftOpen(): Promise<void> {
      const saved = deps.state.get<Saved>(KEY);
      if (!saved) return;
      const mine = deps.folders();
      if (
        saved.folders.length !== mine.length ||
        !saved.folders.every((f) => mine.includes(f))
      )
        return;
      await put(saved);
    },
  };
}
