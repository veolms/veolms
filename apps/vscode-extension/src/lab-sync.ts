import { writeFile } from "node:fs/promises";

import {
  CODING_LIMITS,
  editorLabFilesSchema,
  saveCodingDraftResponseSchema,
  type EditorLabFiles,
} from "@veolms/contracts";

import { ApiError, type Api } from "./api.ts";
import { readLabState, writeLabState, type LabState } from "./lab-state.ts";
import {
  OpenFileError,
  placeFile,
  readIfExists,
  sha256,
  writeKeepingMine,
} from "./local-fs.ts";
import { checkRelativePath } from "./open-file.ts";

/** Wait this long after the last save before uploading. */
export const QUIET_MS = 2000;
/** The server allows 6 draft saves a minute; 10.5 s apart keeps one learner under it. */
export const MIN_GAP_MS = 10_500;
export const RETRY_MS = 30_000;
export const RETRY_429_MS = 15_000;

export const KEEP_LOCAL = "Keep my local code";
export const USE_ONLINE = "Use the online code";
export const COMPARE = "Compare";
export const REFRESH_STARTER = "Refresh starter files";
export const KEEP_MY_FILES = "Keep my files";

export type SyncDecision =
  | { action: "none" }
  | { action: "record"; syncedAt: string }
  | { action: "pull" }
  | { action: "push" }
  | { action: "ask" }
  | { action: "new-version" };

/**
 * What to do about one lab. `disk` is path -> sha256 of the text on disk
 * (undefined: no such file). Pure: the caller reads and acts.
 */
export function decideSync(input: {
  state: LabState;
  disk: Record<string, string | undefined>;
  online: {
    versionId: string;
    editable: string[];
    draft: {
      files: { path: string; content: string }[];
      updatedAt: string;
    } | null;
  };
}): SyncDecision {
  const { state, disk, online } = input;
  if (online.versionId !== state.versionId) return { action: "new-version" };
  const { draft } = online;
  const newer =
    draft !== null &&
    (state.syncedAt === null ||
      Date.parse(draft.updatedAt) > Date.parse(state.syncedAt));
  const localChanged = [
    ...new Set([...Object.keys(state.files), ...online.editable]),
  ].some((path) => disk[path] !== state.files[path]);
  if (!newer) return { action: localChanged ? "push" : "none" };
  if (draft.files.every((f) => sha256(f.content) === disk[f.path]))
    return { action: "record", syncedAt: draft.updatedAt };
  // A submit stores the same text at a later time: only the clock moved, so it is not newer code.
  if (draft.files.every((f) => sha256(f.content) === state.files[f.path]))
    return localChanged
      ? { action: "push" }
      : { action: "record", syncedAt: draft.updatedAt };
  return { action: localChanged ? "ask" : "pull" };
}

export interface LabSyncDeps {
  api: Pick<Api, "get" | "put"> & Partial<Pick<Api, "account">>;
  now(): number;
  timers: {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
  };
  ask(message: string, choices: string[]): Promise<string | undefined>;
  compare(
    folder: string,
    pairs: { path: string; online: string }[],
  ): Promise<void>;
  showError(message: string): void;
  /** Saves the folder's open, unsaved files; true when there were any. */
  saveTyped?(folder: string): Promise<boolean>;
  /** Time spent coding: goes up with the code, and `credited` says the site has counted some. */
  active?: {
    take(folder: string, most: number): number;
    giveBack(folder: string, seconds: number): void;
    credited(site: string): void;
  };
}

type Outcome = "none" | "pulled" | "pushed" | "recorded" | "resolved";
/**
 * "offline": the site could not be reached (or was too busy), so the call will be tried again.
 * "signed-out": nobody (or the wrong account) is signed in, a 401; not retried, the extension already asks to sign in.
 * "failed": the site answered and refused. "error": this computer's files could not be read or written.
 */
type Result =
  Outcome | "blocked" | "failed" | "offline" | "signed-out" | "error";
type Refusal = "failed" | "offline" | "signed-out";
/** A question the learner has not answered yet. It never rejects. */
interface Question {
  pending: Promise<Result>;
}

const safe = (path: string): boolean => {
  try {
    checkRelativePath(path);
    return true;
  } catch {
    return false;
  }
};

const enc = encodeURIComponent;

/**
 * Keeps a lab folder and its online draft the same, asking before anything of
 * the learner's is replaced. Uploads wait for quiet and are spaced apart, so
 * continuous saving stays under the server's draft limit.
 */
export type LabSync = ReturnType<typeof createLabSync>;

export function createLabSync(deps: LabSyncDeps) {
  const { api, timers, showError } = deps;
  const dirty = new Set<string>();
  /** Folders whose question was dismissed: nothing uploads until the next check. */
  const dismissed = new Set<string>();
  const questions = new Map<string, Promise<Result>>();
  const tails = new Map<string, Promise<unknown>>();
  const pulls = new Map<string, number>();
  let timer: unknown;
  let lastUpload = -Infinity;
  let notBefore = -Infinity;
  let disposed = false;
  // Not repeated for the same files on every upload.
  const reported = new Map<string, string>();

  /** One step at a time per folder. A question's waiting is never inside one. */
  const locked = <T>(folder: string, work: () => Promise<T>): Promise<T> => {
    const run = (tails.get(folder) ?? Promise.resolve()).then(work);
    tails.set(
      folder,
      run.catch(() => undefined),
    );
    return run;
  };

  function schedule(delay: number): void {
    if (disposed) return;
    if (timer !== undefined) timers.clearTimeout(timer);
    const now = deps.now();
    const wait = Math.max(
      delay,
      lastUpload + MIN_GAP_MS - now,
      notBefore - now,
    );
    timer = timers.setTimeout(() => {
      timer = undefined;
      void tick();
    }, wait);
  }

  async function tick(): Promise<void> {
    const [folder] = dirty;
    if (folder === undefined) return;
    dirty.delete(folder);
    await run(folder).catch(() =>
      showError("The lab files could not be synced. Check the folder."),
    );
    if (dirty.size > 0) schedule(QUIET_MS);
  }

  /** Not uploaded, not lost: a call that can be tried again stays dirty and goes again later. */
  function failed(folder: string, error: unknown): Refusal {
    if (!(error instanceof ApiError)) throw error;
    const { status } = error;
    if (status === 401) return "signed-out";
    if (status === 429 || status === 0 || status >= 500) {
      const delay = status === 429 ? RETRY_429_MS : RETRY_MS;
      dirty.add(folder);
      notBefore = deps.now() + delay;
      schedule(delay);
      return "offline";
    }
    showError(error.message);
    return "failed";
  }

  /** A path read from disk, or nothing when it is not a safe place in the folder. */
  async function readText(
    folder: string,
    path: string,
  ): Promise<{ text: string | undefined } | undefined> {
    try {
      const file = await placeFile(folder, checkRelativePath(path));
      return { text: await readIfExists(file) };
    } catch (error) {
      if (error instanceof OpenFileError) return undefined;
      throw error;
    }
  }

  /**
   * The text of the lab's editable paths, and the state cut to those paths.
   * Only what the server lists as editable is ever read, synced or uploaded:
   * a path the state file names beyond that (an old version's file, or an
   * edited lab.json) is left alone.
   */
  async function load(folder: string, raw: LabState, editable: string[]) {
    const texts: Record<string, string | undefined> = {};
    for (const path of new Set(editable)) {
      if (!safe(path)) continue;
      const read = await readText(folder, path);
      if (read) texts[path] = read.text;
    }
    const files: Record<string, string> = {};
    for (const path of Object.keys(raw.files))
      if (path in texts) files[path] = raw.files[path]!;
    return { state: { ...raw, files }, texts };
  }

  /**
   * Files into the folder. A different local text is kept as a backup first,
   * unless it is exactly what the state says was last synced: that text is
   * already online, so nothing of the learner's is replaced.
   */
  async function writeAll(
    folder: string,
    files: Iterable<{ path: string; content: string }>,
    hashes: Record<string, string>,
    synced: Record<string, string> = {},
  ): Promise<void> {
    for (const { path, content } of files) {
      try {
        const file = await placeFile(folder, checkRelativePath(path));
        const current = await readIfExists(file);
        if (current !== undefined && sha256(current) === synced[path])
          await writeFile(file, content, "utf8");
        else await writeKeepingMine(file, content);
        hashes[path] = sha256(content);
      } catch (error) {
        if (!(error instanceof OpenFileError)) throw error;
      }
    }
  }

  async function pull(
    folder: string,
    state: LabState,
    files: { path: string; content: string }[],
    updatedAt: string,
  ): Promise<void> {
    const hashes = { ...state.files };
    await writeAll(folder, files, hashes, state.files);
    await writeLabState(folder, {
      ...state,
      files: hashes,
      syncedAt: updatedAt,
    });
    pulls.set(folder, (pulls.get(folder) ?? 0) + 1);
  }

  async function push(
    folder: string,
    state: LabState,
    texts: Record<string, string | undefined>,
  ): Promise<"pushed" | "none" | Refusal> {
    const files: { path: string; content: string }[] = [];
    const skipped: string[] = [];
    for (const [path, content] of Object.entries(texts)) {
      if (content === undefined) continue;
      if (
        files.length >= CODING_LIMITS.maxFiles ||
        Buffer.byteLength(content, "utf8") > CODING_LIMITS.maxFileBytes
      )
        skipped.push(path);
      else files.push({ path, content });
    }
    const note = skipped.join(", ");
    if (note && reported.get(folder) !== note) {
      reported.set(folder, note);
      showError(
        `Not saved online (over 10 files or 64 KB): ${note}. They stay on your computer.`,
      );
    } else if (!note) reported.delete(folder);
    if (files.length === 0) return "none";
    lastUpload = deps.now();
    const activeSeconds =
      deps.active?.take(folder, CODING_LIMITS.maxActiveSecondsPerSave) ?? 0;
    try {
      const saved = await api
        .put(
          state.site,
          `/coding-assignments/${enc(state.assignmentId)}/draft`,
          {
            versionId: state.versionId,
            files,
            ...(activeSeconds > 0 && { activeSeconds }),
          },
          saveCodingDraftResponseSchema,
          state.account,
        )
        .catch((error: unknown) => {
          deps.active?.giveBack(folder, activeSeconds);
          throw error;
        });
      if (activeSeconds > 0) deps.active?.credited(state.site);
      // What was sent, not what the file says now: a change made during the upload is still to go.
      const hashes: Record<string, string> = {};
      for (const path of Object.keys(texts)) {
        const sent = files.find((f) => f.path === path);
        if (sent) hashes[path] = sha256(sent.content);
        else if (texts[path] !== undefined && state.files[path])
          hashes[path] = state.files[path];
      }
      await writeLabState(folder, {
        ...state,
        files: hashes,
        syncedAt: saved.savedAt,
      });
      return "pushed";
    } catch (error) {
      return failed(folder, error);
    }
  }

  /** A new version: the starter replaces the folder's files, each differing local file kept. */
  async function refresh(
    folder: string,
    state: LabState,
    data: EditorLabFiles,
  ): Promise<void> {
    const editable = new Map(data.editable.map((f) => [f.path, f.content]));
    // A draft already saved for this version is the learner's work: it wins over the starter.
    if (data.draft?.versionId === data.versionId)
      for (const f of data.draft.files)
        if (editable.has(f.path)) editable.set(f.path, f.content);
    const files: Record<string, string> = {};
    const readOnly: Record<string, string> = {};
    await writeAll(
      folder,
      [...editable].map(([path, content]) => ({ path, content })),
      files,
    );
    await writeAll(folder, data.readOnly, readOnly);
    if (
      !Object.hasOwn(files, data.entry.file) &&
      !Object.hasOwn(readOnly, data.entry.file)
    )
      throw new OpenFileError(
        "This lab's main file could not be set up safely.",
      );
    await writeLabState(folder, {
      ...state,
      versionId: data.versionId,
      kind: data.kind,
      entry: data.entry.file,
      // Seen: an older draft must not be pulled over the new starter.
      syncedAt: data.draft?.updatedAt ?? state.syncedAt,
      files,
      readOnly,
    });
  }

  function startQuestion(folder: string, ask: () => Promise<Result>): Question {
    const pending = ask()
      .catch((): Result => {
        showError("The lab files could not be synced. Check the folder.");
        return "error";
      })
      .finally(() => questions.delete(folder));
    questions.set(folder, pending);
    return { pending };
  }

  /** The state and files as they are now: the learner may have typed while the question was open. */
  async function fresh(folder: string, editable: string[]) {
    const raw = await readLabState(folder);
    return raw ? { raw, ...(await load(folder, raw, editable)) } : undefined;
  }

  async function reconcile(
    folder: string,
    timeOnly = false,
    asked?: string,
  ): Promise<Result | Question> {
    const open = questions.get(folder);
    if (open) return { pending: open };
    const stored = await readLabState(folder);
    if (!stored) return "none";
    try {
      // The folder's owner, not whoever is signed in: another account's call is refused before it is sent.
      const account =
        stored.account ?? asked ?? (await api.account?.(stored.site));
      const raw = { ...stored, account };
      const data = await api.get(
        raw.site,
        `/editor/labs/${enc(raw.assignmentId)}/files`,
        editorLabFilesSchema,
        account,
      );
      // A folder from an older version belongs to the first account that syncs it.
      if (account !== stored.account) await writeLabState(folder, raw);
      const editable = data.editable.filter((f) => safe(f.path));
      const editablePaths = editable.map((f) => f.path);
      // The web's rule: a draft counts for editable paths only.
      const draft = data.draft && {
        files: data.draft.files.filter((f) => editablePaths.includes(f.path)),
        updatedAt: data.draft.updatedAt,
      };
      const { state, texts } = await load(folder, raw, editablePaths);
      const disk = Object.fromEntries(
        Object.entries(texts).map(([p, t]) => [
          p,
          t === undefined ? undefined : sha256(t),
        ]),
      );
      const decision = decideSync({
        state,
        disk,
        online: { versionId: data.versionId, editable: editablePaths, draft },
      });
      // The learner is typing: nothing is asked and no file is replaced now.
      if (timeOnly)
        return decision.action === "none" || decision.action === "push"
          ? push(folder, state, texts)
          : "none";
      // Online code is about to take the place of a file here: what is typed but not saved counts as the learner's too.
      if (
        ["pull", "ask", "new-version"].includes(decision.action) &&
        (await deps.saveTyped?.(folder))
      )
        return reconcile(folder, false, asked);
      switch (decision.action) {
        case "none":
          return "none";
        case "record": {
          const files = { ...state.files };
          for (const f of draft!.files) files[f.path] = disk[f.path]!;
          await writeLabState(folder, {
            ...state,
            files,
            syncedAt: decision.syncedAt,
          });
          return "recorded";
        }
        case "pull":
          await pull(folder, state, draft!.files, draft!.updatedAt);
          return "pulled";
        case "push":
          return push(folder, state, texts);
        case "ask":
          return startQuestion(folder, () => askConflict(folder, data, draft!));
        case "new-version":
          return startQuestion(folder, () => askNewVersion(folder, data));
      }
    } catch (error) {
      if (timeOnly) return "none"; // The time stays gathered for the next one.
      return failed(folder, error);
    }
  }

  async function askConflict(
    folder: string,
    data: EditorLabFiles,
    draft: { files: { path: string; content: string }[]; updatedAt: string },
  ): Promise<Result> {
    for (;;) {
      const choice = await deps.ask(
        `The online code for "${data.title}" is newer than your local code, and you changed it here too.`,
        [KEEP_LOCAL, USE_ONLINE, COMPARE],
      );
      if (choice === COMPARE) {
        await deps.compare(
          folder,
          draft.files.map((f) => ({ path: f.path, online: f.content })),
        );
        continue;
      }
      if (choice !== KEEP_LOCAL && choice !== USE_ONLINE) {
        dismissed.add(folder);
        return "blocked";
      }
      return locked(folder, async () => {
        try {
          const now = await fresh(
            folder,
            data.editable.map((f) => f.path),
          );
          if (!now) return "none";
          if (choice === USE_ONLINE)
            await pull(folder, now.state, draft.files, draft.updatedAt);
          else {
            const pushed = await push(folder, now.state, now.texts);
            if (pushed !== "pushed" && pushed !== "none") return pushed;
          }
          return "resolved";
        } catch (error) {
          return failed(folder, error);
        }
      });
    }
  }

  async function askNewVersion(
    folder: string,
    data: EditorLabFiles,
  ): Promise<Result> {
    const choice = await deps.ask(
      `"${data.title}" was updated by its author. Refresh the starter files? Your files are kept as .local-backup copies.`,
      [REFRESH_STARTER, KEEP_MY_FILES],
    );
    if (choice !== REFRESH_STARTER && choice !== KEEP_MY_FILES) {
      dismissed.add(folder);
      return "blocked";
    }
    return locked(folder, async () => {
      const raw = await readLabState(folder);
      if (!raw) return "none";
      if (choice === REFRESH_STARTER) await refresh(folder, raw, data);
      else await writeLabState(folder, { ...raw, versionId: data.versionId });
      return "resolved";
    });
  }

  /** One round for a folder: read, decide, act. A question is returned, not waited on. */
  const run = (folder: string, asked?: string): Promise<Result | Question> =>
    locked(folder, () => reconcile(folder, false, asked));

  return {
    /** Sends the coding time while the learner types: the site counts at most two minutes for a first save, and later only the time since the last one. */
    async sendTime(folder: string): Promise<void> {
      if (dismissed.has(folder) || questions.has(folder)) return;
      await locked(folder, () => reconcile(folder, true));
    },
    /** "blocked": a question is open. "offline": the site could not be reached. "signed-out": a 401. "failed": the site refused. "error": this computer's files. */
    async check(
      folder: string,
      /** `account`: who asked; a folder that names no owner is synced as them, not as whoever is signed in by now. */
      opts: { wait: boolean; account?: string },
    ): Promise<Result> {
      dismissed.delete(folder);
      dirty.delete(folder); // this uploads it
      const result = await run(folder, opts.account);
      return typeof result === "string"
        ? result
        : opts.wait
          ? await result.pending
          : "blocked";
    },

    /** How often online code took the place of the files here: files read before the last time are old. */
    pulls: (folder: string): number => pulls.get(folder) ?? 0,

    /** Whether a file of the lab is no longer what was last synced, told from this computer alone. */
    async changedHere(folder: string): Promise<boolean> {
      const state = await readLabState(folder);
      for (const [path, hash] of Object.entries(state?.files ?? {})) {
        const read = safe(path) ? await readText(folder, path) : undefined;
        if (read && (read.text === undefined || sha256(read.text) !== hash))
          return true;
      }
      return false;
    },

    /** Something in the folder was saved: upload after a quiet moment. */
    markDirty(folder: string): void {
      if (disposed || dismissed.has(folder) || questions.has(folder)) return;
      dirty.add(folder);
      schedule(QUIET_MS);
    },

    dispose(): void {
      disposed = true;
      if (timer !== undefined) timers.clearTimeout(timer);
      timer = undefined;
    },
  };
}
