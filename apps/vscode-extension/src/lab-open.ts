/**
 * Opening a lab changes the screen once. The lab on screen stays as it is until
 * the new one is here with its task, and of two quick presses only the last
 * one opens.
 */
export function createLabOpening(deps: {
  /** Marks the lab in the list as on its way; what it returns takes that off. */
  mark(assignmentId: string): () => void;
  /** How long a lab that has its files waits for its task. */
  waitMs: number;
}) {
  let newest = 0;
  return async <T>(
    assignmentId: string,
    lab: {
      /** The lab's files; undefined when it is not to be opened. */
      files(): Promise<T | undefined>;
      /** Its task and past tries, asked for together with the files. */
      rest(): Promise<unknown>;
      show(files: T): Promise<void>;
      failed(error: unknown): void;
    },
  ): Promise<void> => {
    const mine = ++newest;
    const done = deps.mark(assignmentId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Without them the lab still opens, and says itself what is missing.
      const rest = lab.rest().catch(() => {});
      const files = await lab.files();
      if (files === undefined || mine !== newest) return;
      await Promise.race([
        rest,
        new Promise((late) => (timer = setTimeout(late, deps.waitMs))),
      ]);
      if (mine === newest) await lab.show(files);
    } catch (error) {
      // The learner is on the way to another lab already.
      if (mine === newest) lab.failed(error);
    } finally {
      clearTimeout(timer);
      done();
    }
  };
}
