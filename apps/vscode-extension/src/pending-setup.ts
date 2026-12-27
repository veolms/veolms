import { isAbsolute, relative, resolve, sep } from "node:path";

const KEY = "pendingSetup";
const FOLDER_KEY = "practiceFolder";
const MAX_AGE_MS = 10 * 60 * 1000;

export type PendingSetup =
  | { kind: "course"; site: string; courseId: string }
  | {
      kind: "section";
      site: string;
      courseId: string;
      sectionId: string;
      /** The account that asked: another one signed in later does not inherit it. */
      account: string;
    }
  /** The practice folder was made from Get started: that page comes back. */
  | { kind: "start" }
  | {
      kind: "lab";
      site: string;
      courseId: string;
      lessonId: string;
      assignmentId: string;
      /** The account that asked, as for a section; missing in a request from an older version. */
      account?: string;
    };

/**
 * What the learner asked for before a folder was open, with the folder they
 * picked. Opening a folder reloads the window, so the request is kept in
 * storage that outlives it and is picked up once, within ten minutes, by the
 * window that opens that folder. Any other window leaves it alone.
 */
export function createPendingSetup(
  memento: {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): PromiseLike<void>;
  },
  now: () => number,
  caseInsensitive: boolean = process.platform === "win32",
) {
  const normal = (path: string) =>
    caseInsensitive ? resolve(path).toLowerCase() : resolve(path);
  // True when `folder` is the workspace folder itself or inside it.
  const within = (folder: string, workspace: string) => {
    const rel = relative(normal(workspace), normal(folder));
    return (
      rel === "" ||
      (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
    );
  };
  return {
    async set(action: PendingSetup, folder: string): Promise<void> {
      await memento.update(KEY, { action, folder, at: now() });
      await memento.update(FOLDER_KEY, folder);
    },
    /** The folder the learner made or chose last, in any window. */
    lastFolder: () => memento.get<string>(FOLDER_KEY),
    take(workspaceFolders: string[]): PendingSetup | undefined {
      const saved = memento.get<{
        action: PendingSetup;
        folder: string;
        at: number;
      }>(KEY);
      if (!saved) return undefined;
      if (now() - saved.at > MAX_AGE_MS) {
        void memento.update(KEY, undefined);
        return undefined;
      }
      if (!workspaceFolders.some((w) => within(saved.folder, w)))
        return undefined;
      void memento.update(KEY, undefined);
      return saved.action;
    },
  };
}
