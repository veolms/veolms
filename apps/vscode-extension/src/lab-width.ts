import { id } from "./flavour.ts";

/** What the Lab page measured: its own width and the whole window's. */
export interface Size {
  width: number;
  windowWidth: number;
}

/** What one "Increase Current View Size" adds. */
const STEP = 60;

type Run = (command: string, ...args: unknown[]) => Thenable<unknown>;

/** A hidden or half-laid-out page reads tiny. */
const real = ({ width, windowWidth }: Size) =>
  width >= 40 && windowWidth > width;

export function widenSteps(width: number, windowWidth: number): number {
  if (!real({ width, windowWidth })) return 0;
  const want = Math.min(640, 0.44 * windowWidth);
  return Math.max(0, Math.min(8, Math.round((want - width) / STEP)));
}

/**
 * The right side bar opens 290px wide and VS Code has no way to set it. With a small tree view focused
 * beside the Lab view, "Increase Current View Size" widens the bar. Once ever: after that the width is the learner's.
 */
export function createLabWidth(deps: {
  state: {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): Thenable<void>;
  };
  run: Run;
  /** VS Code's window.zoomLevel. */
  zoom(): number;
  log(line: string): void;
}) {
  const done = id("labWidened");
  const making = (on: boolean) => deps.run("setContext", id("makingRoom"), on);
  return {
    async widen(size: Size | undefined): Promise<void> {
      if (deps.state.get(done) || !size) return;
      // Zoom shrinks the page's own width, not the window's: both go into the page's pixels.
      const windowWidth = size.windowWidth / 1.2 ** deps.zoom();
      if (!real({ width: size.width, windowWidth })) return;
      const steps = widenSteps(size.width, windowWidth);
      // A small window needs no press: a later, bigger one still may.
      if (!steps) return;
      try {
        // Before the first press, so a failure is never tried again.
        await deps.state.update(done, true);
        try {
          await making(true);
          await deps.run(`${id("room")}.focus`);
          for (let i = 0; i < steps; i++)
            await deps.run("workbench.action.increaseViewSize");
        } finally {
          await making(false);
        }
      } catch (error) {
        deps.log(`Could not widen the lab panel: ${String(error)}`);
      }
    },
  };
}

/** The Lab view comes up, wide enough, and the keyboard goes back to the code. */
export function createShowStrip(deps: {
  run: Run;
  size(): Promise<Size | undefined>;
  widen(size: Size | undefined): Promise<void>;
}): () => Promise<void> {
  return async () => {
    await deps.run(`${id("strip")}.focus`);
    await deps.widen(await deps.size());
    await deps.run("workbench.action.focusActiveEditorGroup");
  };
}
