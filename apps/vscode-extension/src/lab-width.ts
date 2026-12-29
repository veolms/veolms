import { id } from "./flavour.ts";

/** What a bar's page measured: its own width and the whole window's. */
export interface Size {
  width: number;
  windowWidth: number;
  /** The Lab page has the keyboard. */
  keyboard?: boolean;
}

/** What one "Increase Current View Size" adds. */
const STEP = 60;

/**
 * How narrow a learner can leave each bar: half a press under `least`, so 260px and 420px. VS Code itself stops at 170px and has no setting for it, so a
 * bar left clearly narrower than its `least` is widened again, in whole presses. A small window gives each no more than its
 * `share`, or the two would take the room from each other. `view` is the small view that takes the presses.
 */
const BARS = {
  labs: { least: 290, share: 0.2, view: "listRoom", shows: "makingListRoom" },
  lab: { least: 450, share: 0.35, view: "room", shows: "makingRoom" },
} as const;
export type Bar = keyof typeof BARS;

/** Under this, both bars at their least leave no room for the code: they stay as they are. */
const ROOMY = 870;

/** No new width for this long: the learner has most likely let go of the edge (VS Code does not say). */
const SETTLED = 200;

type Run = (command: string, ...args: unknown[]) => Thenable<unknown>;

/** A hidden or half-laid-out page reads tiny. */
const real = ({ width, windowWidth }: Size) =>
  width >= 40 && windowWidth > width;

export function widenSteps(width: number, windowWidth: number): number {
  if (!real({ width, windowWidth })) return 0;
  const want = Math.min(640, 0.44 * windowWidth);
  return Math.max(0, Math.min(8, Math.round((want - width) / STEP)));
}

/** The presses that bring a bar left too narrow back to its least. */
export function stepsBack(bar: Bar, { width, windowWidth }: Size): number {
  if (!real({ width, windowWidth }) || windowWidth < ROOMY) return 0;
  const { least, share } = BARS[bar];
  const want = Math.min(least, share * windowWidth);
  return Math.max(0, Math.round((want - width) / STEP));
}

/**
 * The right side bar opens 290px wide and VS Code has no way to set it. With a small tree view focused
 * beside the page, "Increase Current View Size" widens its bar. `widen` does it once ever: after that the
 * width is the learner's, and `keep` only holds the least.
 */
export function createLabWidth(deps: {
  state: {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): Thenable<void>;
  };
  run: Run;
  /** VS Code's window.zoomLevel. Zooming one window does not change it, and nothing else says so. */
  zoom(): number;
  log(line: string): void;
}) {
  const done = id("labWidened");
  // Zoom shrinks the page's own width, not the window's: both go into the page's pixels.
  const unzoomed = ({ width, windowWidth }: Size): Size => ({
    width,
    windowWidth: windowWidth / 1.2 ** deps.zoom(),
  });
  let busy = 0;
  let last = Promise.resolve();
  /** One bar at a time, until the keyboard is back: the presses go to whichever bar has it. */
  function alone(work: () => Promise<void>): Promise<void> {
    busy++;
    const mine = last.then(work).finally(() => busy--);
    last = mine.catch(() => {});
    return mine;
  }
  async function press(bar: Bar, steps: number): Promise<void> {
    const { view, shows } = BARS[bar];
    const show = (on: boolean) => deps.run("setContext", id(shows), on);
    try {
      await show(true);
      await deps.run(`${id(view)}.focus`);
      for (let i = 0; i < steps; i++)
        await deps.run("workbench.action.increaseViewSize");
    } finally {
      await show(false);
    }
  }
  const waiting: { [bar in Bar]?: NodeJS.Timeout } = {};
  const latest: { [bar in Bar]?: [Size, () => boolean] } = {};
  // The size a bar was widened from, until it has another one: a window with no room to give is asked once.
  const asked: { [bar in Bar]?: string } = {};
  const text = (size: Size) => `${size.width} of ${size.windowWidth}`;
  // With no room for both, each bar takes it from the other: after a few turns they stop.
  let turn: { bar?: Bar; at: number; n: number } = { at: 0, n: 0 };
  // The learner may be typing in one of the Lab page's boxes.
  let typing = () => false;
  async function hold(bar: Bar, size: Size): Promise<void> {
    const steps = stepsBack(bar, unzoomed(size));
    if (!steps || asked[bar]) return;
    asked[bar] = text(size);
    const soon = Date.now() - turn.at < 1500;
    const n = soon ? turn.n + (turn.bar === bar ? 0 : 1) : 0;
    turn = { bar, at: Date.now(), n };
    if (n > 2) return;
    try {
      await alone(async () => {
        const page = typing();
        await press(bar, steps);
        // shortcut: a terminal that had the keyboard loses it to the code; VS Code does not say it had it.
        await deps.run(
          page
            ? `${id("strip")}.focus`
            : "workbench.action.focusActiveEditorGroup",
        );
        turn.at = Date.now();
      });
    } catch (error) {
      deps.log(`Could not hold the width of a side bar: ${String(error)}`);
    }
  }
  function settle(bar: Bar, size: Size, shown: () => boolean): void {
    clearTimeout(waiting[bar]);
    waiting[bar] = setTimeout(
      () => {
        // The presses themselves change the size: what counts is the size after them.
        if (busy) settle(bar, size, shown);
        else if (shown()) void hold(bar, size);
      },
      // A size from the middle of the presses is soon an old one: a slow page gets longer to say so.
      busy ? 2 * SETTLED : SETTLED,
    );
  }
  return {
    /** A bar's page has a new size. `shown` says whether it is on screen: a closed bar stays closed. */
    keep(bar: Bar, size: Size, shown: () => boolean): void {
      // While a bar is widened the page has lost the keyboard to it, not by the learner's wish.
      if (bar === "lab" && !busy) typing = () => !!size.keyboard && shown();
      if (asked[bar] !== text(size)) asked[bar] = undefined;
      latest[bar] = [size, shown];
      settle(bar, size, shown);
    },
    /** A column of code closed: a bar that was refused the room may have it now. */
    roomier(): void {
      turn = { at: 0, n: 0 };
      for (const bar of ["labs", "lab"] as const) {
        asked[bar] = undefined;
        if (latest[bar]) settle(bar, ...latest[bar]);
      }
    },
    async widen(size: Size | undefined): Promise<void> {
      if (deps.state.get(done) || !size) return;
      const { width, windowWidth } = unzoomed(size);
      const steps = widenSteps(width, windowWidth);
      // A small window needs no press: a later, bigger one still may.
      if (!steps) return;
      try {
        // Before the first press, so a failure is never tried again.
        await deps.state.update(done, true);
        await alone(() => press("lab", steps));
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
