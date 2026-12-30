import { id } from "./flavour.ts";
import type { RunState } from "./run-check.ts";

export type TipId = "run" | "wrong" | "hint" | "keys";

/** What the panel shows now, as far as a tip cares. */
export type Moment =
  | {
      in: "lab";
      phase: RunState["phase"];
      runs: number;
      failed: boolean;
      win: boolean;
      hintOpen: boolean;
    }
  | { in: "quiz"; choices: boolean };

const TEXT: Record<TipId, string> = {
  run: "Write your code, then press Run.",
  wrong:
    "The first check that failed is open. It shows what was expected and what your code gave.",
  hint: "Stuck? Press Hint.",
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
  ];
  return now.filter(([, fits]) => fits).map(([tip]) => tip);
}

/** Small tips, one at a time, each gone for good on this computer once done with. */
export function createTips(memento: {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}) {
  const DONE = id("tipsDone");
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
  };
}

export type Tips = ReturnType<typeof createTips>;
