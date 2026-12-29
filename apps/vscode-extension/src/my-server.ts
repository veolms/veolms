import { connect } from "node:net";

import type { CheckTerminal } from "./check-terminal.ts";

export type MyServerState = {
  running: boolean;
  labKey?: string;
  port?: number;
  listening?: boolean;
  note?: string;
  /** It ended by itself: the last of what it printed. */
  ended?: string;
};

type Deps = {
  terminal: Pick<CheckTerminal, "show" | "runProgram" | "begin">;
  freePort(): Promise<number>;
  /** What starts `entry`. */
  nodePath(entry: string): Promise<string>;
  probe?(port: number): Promise<boolean>;
};

const tryConnect = (port: number) =>
  new Promise<boolean>((resolve) => {
    const c = connect(port, "127.0.0.1");
    c.setTimeout(500, () => c.destroy());
    c.once("close", () => resolve(false));
    c.once("connect", () => (c.destroy(), resolve(true)));
    c.once("error", () => resolve(false));
  });

/** Polls every 25 ms (a closed local port answers at once) for up to 5 s, giving up early when `alive` says the program is gone. */
async function waitListening(
  probe: (port: number) => Promise<boolean>,
  port: number,
  alive: () => boolean,
) {
  const deadline = Date.now() + 5000;
  while (alive() && Date.now() < deadline) {
    if (await probe(port)) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

/** The learner's own server, started by us so we know its port and can stop it. */
export function createMyServer(deps: Deps) {
  const probe = deps.probe ?? tryConnect;
  const listeners = new Set<() => void>();
  let st: MyServerState = { running: false };
  let ac: AbortController | undefined;
  const set = (s: MyServerState) => {
    st = s;
    listeners.forEach((l) => l());
  };

  function stop(note?: string) {
    ac?.abort();
    ac = undefined;
    set({ running: false, ...(note ? { note } : {}) });
  }

  return {
    async start(lab: { labKey: string; folder: string; entry: string }) {
      stop();
      const mine = new AbortController();
      ac = mine;
      const [port, node] = await Promise.all([
        deps.freePort(),
        deps.nodePath(lab.entry),
      ]);
      if (ac !== mine) return; // stopped or restarted while we waited
      set({ running: true, labKey: lab.labKey, port });
      deps.terminal.begin?.(lab.folder);
      void deps.terminal
        .runProgram({
          node,
          folder: lab.folder,
          entry: lab.entry,
          port,
          waitMs: 86_400_000,
          signal: mine.signal,
        })
        .then((ended) => {
          if (ac !== mine) return;
          ac = undefined;
          deps.terminal.show(); // it ended by itself: the reason is in there
          set({ ...st, running: false, ended });
        });
      const listening = await waitListening(probe, port, () => ac === mine);
      if (ac !== mine) return;
      if (!listening) deps.terminal.show();
      set({
        ...st,
        listening,
        ...(listening
          ? {}
          : {
              note: "Your code is running, but not on the port it was given. Use listen(process.env.PORT).",
            }),
      });
    },
    stop: () => stop(),
    stopOn(event: "check" | "retarget" | "terminalClosed") {
      stop(
        event === "check" && st.running
          ? "Your server was stopped for the check."
          : undefined,
      );
    },
    state: () => st,
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type MyServer = ReturnType<typeof createMyServer>;
