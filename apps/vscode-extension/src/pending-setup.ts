const KEY = "pendingSetup";
const MAX_AGE_MS = 10 * 60 * 1000;

export type PendingSetup =
  | { kind: "course"; site: string; courseId: string }
  | {
      kind: "lab";
      site: string;
      courseId: string;
      lessonId: string;
      assignmentId: string;
    };

/**
 * What the learner asked for before a folder was open. Opening a folder
 * reloads the window, so the request is kept in storage that outlives it and
 * is picked up once, within ten minutes, by the reloaded extension.
 */
export function createPendingSetup(
  memento: {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): PromiseLike<void>;
  },
  now: () => number,
) {
  return {
    async set(action: PendingSetup): Promise<void> {
      await memento.update(KEY, { action, at: now() });
    },
    take(): PendingSetup | undefined {
      const saved = memento.get<{ action: PendingSetup; at: number }>(KEY);
      if (!saved) return undefined;
      void memento.update(KEY, undefined);
      return now() - saved.at > MAX_AGE_MS ? undefined : saved.action;
    },
  };
}
