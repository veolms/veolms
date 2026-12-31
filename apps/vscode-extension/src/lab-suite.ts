import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  codingHintsResponseSchema,
  codingLessonSchema,
  HINT_NOT_SENT,
  sealingKeyResponseSchema,
  type SealingKeyResponse,
  type CodingEntry,
  type CodingFile,
  type CodingHint,
  type CodingLearnerState,
  type CodingSolutionPolicy,
  type CodingSettings,
  type CodingTests,
} from "@veolms/contracts";

import { ApiError, type Api } from "./api.ts";
import { hintOpen } from "./lab-help.ts";
import { readIfExists, sha256 } from "./local-fs.ts";

export const NOT_DOWNLOADED =
  "Open this lab once while online to download its checks.";
const SITE_ONLY = "This lab runs on the website.";

export interface LabSuite {
  assignmentId: string;
  versionId: string;
  suiteHash: string;
  title: string;
  statement: string;
  kind: "function" | "node";
  entry: CodingEntry;
  tests: CodingTests;
  supportFiles: CodingFile[];
  readOnlyFiles: CodingFile[];
  /** A closed hint's `body` is the server's placeholder: read it only by `hintsAt`. */
  hints: CodingHint[];
  /** The server's counts when `hints` were fetched; older saved copies lack it. */
  hintsAt?: HintsAt;
  settings: CodingSettings;
  /** Saved during a quick check: its hints and answer are missing. */
  quickCheck?: true;
  /** When the answer opens, from the assignment; older saved copies lack it. */
  help?: {
    policy: CodingSolutionPolicy;
    after: number;
    hasEditorial: boolean;
  };
}

/** What the server last said about this learner and this lab. */
export type KnownState = Pick<
  CodingLearnerState,
  "failedAttempts" | "passed" | "solutionAvailable"
>;

export type HintsAt = Pick<KnownState, "failedAttempts" | "passed">;

export const pickKnown = (s: KnownState): KnownState => ({
  failedAttempts: s.failedAttempts,
  passed: s.passed,
  solutionAvailable: s.solutionAvailable,
});

export interface SuiteStore {
  read(labKey: string): Promise<LabSuite | undefined>;
  write(labKey: string, suite: LabSuite): Promise<void>;
  /** The site's sealing key, kept beside the suites for offline runs. */
  readKey(site: string): Promise<SealingKeyResponse | undefined>;
  writeKey(site: string, key: SealingKeyResponse): Promise<void>;
  /** Per account: one learner's counts never answer for another. */
  readState(account: string, labKey: string): Promise<KnownState | undefined>;
  writeState(account: string, labKey: string, state: KnownState): Promise<void>;
}

/** Write to a temp file, then rename: a crash never leaves half a file. */
export async function writeAtomic(file: string, text: string): Promise<void> {
  // Unique per write: two writes of one file (the same blob) in a window cannot share a temp file.
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, text, "utf8");
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

const safeJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export function createSuiteStore(root: string): SuiteStore {
  const fileFor = (labKey: string) =>
    join(root, "suites", `${sha256(labKey)}.json`);
  const keyFile = (site: string) =>
    join(root, "suites", `key-${sha256(site)}.json`);
  const stateFile = (account: string, labKey: string) =>
    join(root, "suites", `state-${sha256(`${account}\n${labKey}`)}.json`);
  return {
    async readState(account, labKey) {
      const text = await readIfExists(stateFile(account, labKey));
      const s = (text === undefined ? undefined : safeJson(text)) as
        Partial<KnownState> | undefined;
      return typeof s?.failedAttempts === "number" &&
        typeof s.passed === "boolean" &&
        typeof s.solutionAvailable === "boolean"
        ? pickKnown(s as KnownState)
        : undefined;
    },
    async writeState(account, labKey, state) {
      await mkdir(join(root, "suites"), { recursive: true });
      await writeAtomic(stateFile(account, labKey), JSON.stringify(state));
    },
    async readKey(site) {
      const text = await readIfExists(keyFile(site));
      const parsed = sealingKeyResponseSchema.safeParse(
        text === undefined ? undefined : safeJson(text),
      );
      return parsed.success ? parsed.data : undefined;
    },
    async writeKey(site, key) {
      await mkdir(join(root, "suites"), { recursive: true });
      await writeAtomic(keyFile(site), JSON.stringify(key));
    },
    async read(labKey) {
      const text = await readIfExists(fileFor(labKey));
      if (text === undefined) return undefined;
      try {
        return JSON.parse(text) as LabSuite;
      } catch {
        return undefined;
      }
    },
    async write(labKey, suite) {
      await mkdir(join(root, "suites"), { recursive: true });
      await writeAtomic(fileFor(labKey), JSON.stringify(suite));
    },
  };
}

/**
 * Offline (ApiError status 0, or any non-ApiError), a 5xx, or signed out (401): the cache
 * may stand in, so a downloaded lab still runs here (it is never sent signed out).
 * 403/404 are the site's own refusals and must show.
 */
const mayUseCache = (error: unknown) =>
  !(error instanceof ApiError) ||
  error.status === 0 ||
  error.status === 401 ||
  error.status >= 500;

/** The key hardly ever changes: one asked for in this window is used again this long. */
const KEY_FRESH_MS = 10 * 60_000;
const keys = new WeakMap<
  SuiteStore,
  Map<string, { key: SealingKeyResponse; at: number }>
>();

/**
 * The key attempts are sealed to. Asks the site and keeps the answer; with no
 * answer (offline, or the site has no key) the kept copy stands in. Never throws.
 */
export async function loadSealingKey(
  deps: { api: Pick<Api, "get">; store: SuiteStore },
  site: string,
  now = Date.now(),
): Promise<SealingKeyResponse | undefined> {
  const mine = keys.get(deps.store) ?? new Map();
  keys.set(deps.store, mine);
  const kept = mine.get(site);
  if (kept && now - kept.at < KEY_FRESH_MS) return kept.key;
  try {
    const key = await deps.api.get(
      site,
      "/coding-attempts/sealing-key",
      sealingKeyResponseSchema,
    );
    mine.set(site, { key, at: now });
    // A key that could not be kept is still good for this send.
    await deps.store.writeKey(site, key).catch(() => {});
    return key;
  } catch {
    return deps.store.readKey(site).catch(() => undefined);
  }
}

interface SuiteDeps {
  api: Pick<Api, "get"> & Partial<Pick<Api, "account">>;
  store: SuiteStore;
}
const loading = new WeakMap<SuiteStore, Map<string, Promise<LabSuite>>>();

/** The panel and the opening ask for a new lab together: both get the one answer. */
export async function loadSuite(
  deps: SuiteDeps,
  site: string,
  assignmentId: string,
): Promise<LabSuite> {
  // Asked as this account, so the counts in the reply are filed under it whoever signs in meanwhile.
  const who = await deps.api.account?.(site);
  const mine = loading.get(deps.store) ?? new Map<string, Promise<LabSuite>>();
  loading.set(deps.store, mine);
  const key = `${who ?? ""}\n${site}|${assignmentId}`;
  let running = mine.get(key);
  if (!running) {
    running = readSuite(deps, site, assignmentId, who).finally(() =>
      mine.delete(key),
    );
    mine.set(key, running);
  }
  return running;
}

async function readSuite(
  deps: SuiteDeps,
  site: string,
  assignmentId: string,
  who: string | undefined,
): Promise<LabSuite> {
  const labKey = `${site}|${assignmentId}`;
  let data;
  try {
    data = await deps.api.get(
      site,
      `/coding-assignments/${encodeURIComponent(assignmentId)}`,
      codingLessonSchema,
      who,
    );
  } catch (error) {
    if (!mayUseCache(error)) throw error;
    const cached = await deps.store.read(labKey);
    if (cached) return cached;
    throw new Error(NOT_DOWNLOADED);
  }
  const { exercise } = data;
  if (exercise.kind !== "function" && exercise.kind !== "node")
    throw new Error(SITE_ONLY);
  const suite: LabSuite = {
    assignmentId,
    versionId: exercise.versionId,
    suiteHash: exercise.suiteHash,
    title: exercise.title,
    statement: exercise.statement,
    kind: exercise.kind,
    entry: exercise.entry,
    tests: exercise.tests,
    supportFiles: exercise.supportFiles,
    readOnlyFiles: exercise.starterFiles.filter((f) => f.readOnly),
    hints: exercise.hints,
    // A server from before closed hints sends every text: nothing to fetch later.
    ...(exercise.hints.some((hint) => hint.body === HINT_NOT_SENT) && {
      hintsAt: {
        failedAttempts: data.state?.failedAttempts ?? 0,
        passed: data.state?.passed ?? false,
      },
    }),
    settings: exercise.settings,
    ...(data.quickCheck && { quickCheck: true as const }),
    help: {
      policy: data.assignment.solutionPolicy,
      after: data.assignment.solutionAfterFailedSubmits,
      hasEditorial: exercise.hasEditorial,
    },
  };
  const cached = await deps.store.read(labKey);
  if (
    cached?.versionId !== suite.versionId ||
    cached.suiteHash !== suite.suiteHash ||
    // A quick check takes the hints and the answer away, and gives them back.
    JSON.stringify([cached.hints, cached.help, cached.quickCheck]) !==
      JSON.stringify([suite.hints, suite.help, suite.quickCheck])
  )
    await deps.store.write(labKey, suite);
  if (who && data.state && (await deps.api.account?.(site)) === who)
    await deps.store
      .writeState(who, labKey, pickKnown(data.state))
      .catch(() => {});
  // So an offline run later can still seal its attempt. Not waited for: a stalled
  // key request (15 s at most, see api.ts) must not hold up reading the lab's files or a check.
  // The send path asks for the key itself when it seals.
  void loadSealingKey(deps, site);
  return suite;
}

/**
 * Fetches the hints again when the server's counts open one whose text is not stored.
 * True when new texts were saved. Never throws: offline, what is stored stays.
 */
export async function refreshHints(
  deps: { api: Pick<Api, "get">; store: Pick<SuiteStore, "read" | "write"> },
  site: string,
  assignmentId: string,
  state: HintsAt,
  account?: string,
): Promise<boolean> {
  const labKey = `${site}|${assignmentId}`;
  try {
    const suite = await deps.store.read(labKey);
    const at = suite?.hintsAt;
    if (!at || !suite.hints.some((h) => hintOpen(h, state) && !hintOpen(h, at)))
      return false;
    const { hints } = await deps.api.get(
      site,
      `/coding-assignments/${encodeURIComponent(assignmentId)}/hints`,
      codingHintsResponseSchema,
      account,
    );
    await deps.store.write(labKey, {
      ...suite,
      hints,
      hintsAt: { failedAttempts: state.failedAttempts, passed: state.passed },
    });
    return true;
  } catch {
    return false;
  }
}

/** Downloads a lab's checks when it opens, so the strip and offline runs have them. Never throws. */
export async function prefetchSuite(
  deps: SuiteDeps,
  site: string,
  assignmentId: string,
): Promise<boolean> {
  try {
    await loadSuite(deps, site, assignmentId);
    return true;
  } catch {
    return false; // the strip stays as it is; Run says why
  }
}
