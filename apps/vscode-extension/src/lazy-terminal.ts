import type { CheckTerminal } from "./check-terminal.ts";

/** A terminal made on first use, and made again after the learner closed it. */
export function createLazyTerminal(
  make: () => CheckTerminal,
): CheckTerminal & { current(): CheckTerminal | undefined } {
  let real: CheckTerminal | undefined;
  const get = () => {
    if (!real) {
      const made = (real = make());
      made.onClose?.(() => {
        if (real === made) real = undefined;
      });
    }
    return real;
  };
  return {
    show: () => get().show(),
    runProgram: (a) => get().runProgram(a),
    write: (l) => get().write(l),
    clear: () => get().clear(),
    linkProvider: (f, files) => get().linkProvider(f, files),
    onClose: (l) => get().onClose?.(l),
    dispose: () => real?.dispose(),
    current: () => real,
  };
}
