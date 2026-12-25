/**
 * Shows the last opened item's row in the course list. Never while the view is
 * hidden: `reveal` would switch the side bar to it, so it waits to be shown.
 */
export function createFollow<T>(deps: {
  visible(): boolean;
  find(): Promise<T | undefined>;
  reveal(row: T, withKeyboard: boolean): PromiseLike<void>;
  log(line: string): void;
}) {
  let waiting = false;
  let keyboard = false;
  let latest = 0;
  async function run(): Promise<void> {
    const mine = ++latest;
    waiting = !deps.visible();
    if (waiting) return;
    try {
      const row = await deps.find();
      // A later item was opened meanwhile: its own call reveals it.
      if (mine !== latest || row === undefined) return;
      waiting = !deps.visible();
      if (!waiting) await deps.reveal(row, keyboard);
    } catch (error) {
      deps.log(`courses: could not show where you are — ${String(error)}`);
    }
  }
  return {
    /** `withKeyboard`: the learner asked for the list, so the keyboard goes to the row too. */
    show(withKeyboard = false): void {
      keyboard = withKeyboard;
      void run();
    },
    visibilityChanged(): void {
      if (waiting && deps.visible()) void run();
    },
  };
}
