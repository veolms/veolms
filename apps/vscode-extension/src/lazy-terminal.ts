import type * as vscode from "vscode";

import {
  terminalLinks,
  type CheckTerminal,
  type FileLink,
  type TerminalLab,
} from "./check-terminal.ts";

/** A terminal made on first use, and made again after the learner closed it. */
export function createLazyTerminal(make: () => CheckTerminal): Omit<
  CheckTerminal,
  "linkProvider"
> & {
  linkProvider(
    current: () => TerminalLab | undefined,
  ): vscode.TerminalLinkProvider<FileLink>;
  current(): CheckTerminal | undefined;
} {
  let real: CheckTerminal | undefined;
  const interrupts: Array<() => void> = [];
  let last: string | undefined;
  const get = () => {
    if (!real) {
      const made = (real = make());
      made.onInterrupt?.(() => interrupts.forEach((l) => l()));
      made.onClose?.(() => {
        if (real === made) ((real = undefined), (last = undefined));
      });
    }
    return real;
  };
  return {
    show: () => get().show(),
    runProgram: (a) => get().runProgram(a),
    write: (l) => get().write(l),
    clear: () => get().clear(),
    begin: (folder) => {
      if (last !== undefined && last !== folder) real?.clear();
      last = folder;
    },
    onInterrupt: (l) => void interrupts.push(l),
    // Never calls get(): registering it must not open the terminal.
    linkProvider: (current) => ({
      provideTerminalLinks: (c) =>
        real?.owns?.(c.terminal)
          ? terminalLinks(c.line, true, current()).map((l) => ({
              ...l,
              tooltip: "Open in editor",
            }))
          : [],
      handleTerminalLink: (l) =>
        real?.linkProvider(current).handleTerminalLink(l),
    }),
    owns: (t) => real?.owns?.(t) ?? false,
    onClose: (l) => get().onClose?.(l),
    dispose: () => {
      real?.dispose();
      real = last = undefined; // VS Code reports the close later: the next use must not get this one
    },
    current: () => real,
  };
}
