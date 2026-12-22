import { id } from "./flavour.ts";
import type { RunState } from "./run-check.ts";

export type TipId = "run" | "wrong" | "hint" | "lessons" | "keys";

/** What the panel shows now, as far as a tip cares. */
export type Moment =
  | {
      in: "lab";
      phase: RunState["phase"];
      runs: number;
      failed: boolean;
      win: boolean;
      hintOpen: boolean;
      labsOpened: number;
    }
  | { in: "quiz"; choices: boolean };

const TEXT: Record<TipId, string> = {
  run: "Write your code above, then press Run & check.",
  wrong:
    "A wrong answer is fine. Read why below, change your code and run again.",
  hint: "A hint is open. Look under Help.",
  lessons: "Press All lessons to see your course again.",
  keys: "You can answer with the keys 1 to 4.",
};

/** The tips whose moment this is, first to show first. */
function fitting(m: Moment): TipId[] {
  if (m.in === "quiz") return m.choices ? ["keys"] : [];
  if (m.win || m.phase === "running" || m.phase === "stopped") return [];
  const now: [TipId, boolean][] = [
    ["run", m.runs === 0],
    ["wrong", m.failed],
    ["hint", m.hintOpen],
    ["lessons", m.labsOpened >= 2],
  ];
  return now.filter(([, fits]) => fits).map(([tip]) => tip);
}

/** Small tips, one at a time, each gone for good on this computer once done with. */
export function createTips(memento: {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}) {
  const DONE = id("tipsDone");
  const LABS = id("tipsLabs");
  const gone = () => memento.get<TipId[]>(DONE) ?? [];

  return {
    for(m: Moment): { id: TipId; text: string } | undefined {
      const done = gone();
      const tip = fitting(m).find((t) => !done.includes(t));
      return tip && { id: tip, text: TEXT[tip] };
    },
    async done(tip: TipId): Promise<void> {
      const done = gone();
      if (!done.includes(tip)) await memento.update(DONE, [...done, tip]);
    },
    async again(): Promise<void> {
      await memento.update(DONE, undefined);
    },
    /** Remembers this lab as opened; how many different labs that makes, counted up to two. */
    async labOpened(labKey: string): Promise<number> {
      const labs = memento.get<string[]>(LABS) ?? [];
      // Only whether there are two is ever asked.
      if (labs.length >= 2 || labs.includes(labKey)) return labs.length;
      await memento.update(LABS, [...labs, labKey]);
      return labs.length + 1;
    },
  };
}

export type Tips = ReturnType<typeof createTips>;
