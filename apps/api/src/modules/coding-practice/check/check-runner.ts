import type { FastifyBaseLogger } from "fastify";
import type { CodingTestResult } from "@veolms/contracts";
import type { CheckInput, CheckReport } from "@veolms/code-checker";
import type { ServerConfig } from "@veolms/config";
import { inProcessRunner } from "./in-process-runner.ts";
import { createLambdaRunner, lambdaClientFor } from "./lambda-runner.ts";
import { trustRunner } from "./trust-runner.ts";

export interface CheckRun {
  results: CodingTestResult[];
  passedCount: number;
  totalCount: number;
  failedTestIds: string[];
  nodeVersion: string;
}

export interface CodeCheckRunner {
  readonly kind: "trust" | "in-process" | "lambda";
  check(input: CheckInput, client: CodingTestResult[]): Promise<CheckRun>;
  /** The checker's whole report, for publishing. Absent when no code is run. */
  report?(input: CheckInput): Promise<CheckReport>;
}

/** The check could not run (Lambda down, timeout): try again later, do not call it a fail. */
export class CheckUnavailableError extends Error {}

/** Minutes to wait before try number `tries` + 1: 1, 2, 4 ... up to 60. */
export function retryDelayMs(tries: number): number {
  return Math.min(60, 2 ** Math.max(0, tries)) * 60_000;
}

export function createCodeCheckRunner(
  config: ServerConfig,
  logger?: FastifyBaseLogger,
): CodeCheckRunner {
  switch (config.CODE_CHECK_RUNNER) {
    case "lambda":
      logger?.info("Lab code is re-checked by Lambda.");
      return createLambdaRunner(
        lambdaClientFor(config),
        config.CODE_CHECK_LAMBDA_NAME!,
      );
    case "in-process":
      return inProcessRunner;
    default:
      return trustRunner;
  }
}

// On globalThis for the same reason as setAiProviderForTests (ai.service.ts).
const TEST_RUNNER = Symbol.for("veolms.codeCheck.testRunner");
const slot = globalThis as { [TEST_RUNNER]?: CodeCheckRunner | null };

/** Flow tests swap in a runner that disagrees or is slow. The app never calls this. */
export function setCodeCheckRunnerForTests(runner: CodeCheckRunner | null) {
  slot[TEST_RUNNER] = runner;
}

let created: CodeCheckRunner | null = null;

export function getCodeCheckRunner(
  config: ServerConfig,
  logger?: FastifyBaseLogger,
): CodeCheckRunner {
  return (
    slot[TEST_RUNNER] ?? (created ??= createCodeCheckRunner(config, logger))
  );
}

/** How long a submit waits for the server's check before answering "checking". */
export const CHECK_INLINE_WAIT_MS = 15_000;
const TEST_INLINE_WAIT = Symbol.for("veolms.codeCheck.testInlineWait");
const waitSlot = globalThis as { [TEST_INLINE_WAIT]?: number | null };

/** Flow tests shorten the inline wait. The app never calls this. */
export function setCheckInlineWaitMsForTests(ms: number | null) {
  waitSlot[TEST_INLINE_WAIT] = ms;
}

export const checkInlineWaitMs = () =>
  waitSlot[TEST_INLINE_WAIT] ?? CHECK_INLINE_WAIT_MS;
