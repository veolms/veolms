import type {
  CodingEntry,
  CodingFile,
  CodingTestCase,
  CodingTests,
} from "@veolms/contracts";

/** Marks the harness's own stdout lines; learner console output is ignored. */
export const PREFIX = "@@veo@@ ";

export interface CheckInput {
  kind: "function" | "node";
  /** Editable, read-only and support (hidden) files. */
  files: CodingFile[];
  entry: CodingEntry;
  tests: CodingTests;
  /**
   * Publishing only, never built from a learner's request: a generated case is
   * not judged; its answer comes back as `output`.
   */
  capture?: boolean;
}

/** A superset of `codingTestResultSchema`: {id, passed, ms, message} goes straight into submit. */
export interface CheckResult {
  id: string;
  name: string;
  hidden: boolean;
  passed: boolean;
  ms: number;
  message?: string;
  expected?: string;
  actual?: string;
  call?: string;
  file?: string;
  line?: number;
  /** Generated cases only: the call itself ran past the limit. */
  timedOut?: boolean;
  /** Not the learner's fault (the generator failed): this is no verdict. */
  broken?: boolean;
  /** A generated case's answer in capture mode; a long one as its hash. */
  output?: { value?: unknown; hash?: string };
}

export interface CheckReport {
  results: CheckResult[];
  durationMs: number;
  error?: string;
}

export interface CheckOptions {
  /** Path of the learner's node, or "node". */
  node: string;
  /** Absolute path of the harness file (`.ts` runs through tsx). */
  harness: string;
  signal?: AbortSignal;
  /** The whole suite's limit; 10 000 ms like the website. A seam for tests. */
  suiteTimeoutMs?: number;
  onResult?(result: CheckResult): void;
  /** What the harness and learner code see as process.env; never the parent's secrets. */
  env?: Record<string, string>;
  /**
   * How many processes for the next checks to start early, so none waits for Node to start.
   * Checks still run one at a time. Default 0.
   */
  ahead?: number;
}

/** What run-checks hands the harness for one case (written as job.json). */
export interface CaseJob {
  /** Secret that marks the harness's own result lines. */
  nonce: string;
  dir: string;
  entry: CodingEntry;
  files: string[];
  /** Generated cases: a longer answer is sent back as its hash. */
  answerBytes?: number;
  test: {
    id: string;
    args: unknown[];
    expected: unknown;
    compare?: string;
    timeoutMs: number;
    generate?: CodingTestCase["generate"];
  };
}

/** What run-checks hands the harness for one script test (written as job.json). */
export interface ScriptJob {
  nonce: string;
  dir: string;
  entry: CodingEntry;
  files: string[];
  node: string;
  hookFile: string;
  testSource: string;
  /** The stored id of the test to run. */
  testId: string;
  timeoutMs: number;
}
