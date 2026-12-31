/*
 * What stops a lab with generated ("big") tests from being published. Pure: it
 * reads the lab and the checker's reports. Publishing runs the lab's own answer
 * twice (to get each right answer) and its slow answer once (to see that a slow
 * one really runs out of time).
 */
import path from "node:path";
import {
  canonicalJson,
  CRASH_BIG,
  SUITE_TIMEOUT_MS,
  WRONG_BIG,
  type CheckReport,
} from "@veolms/code-checker";
import {
  CODING_LIMITS,
  type CodingExerciseKind,
  type CodingTestCase,
} from "@veolms/contracts";
import type { CodingContent } from "../shared/coding.suite.ts";

export type StoredAnswer = NonNullable<CodingTestCase["answer"]>;

export function generatedCases(content: CodingContent) {
  return content.tests.format === "cases"
    ? content.tests.cases.filter((test) => test.generate)
    : [];
}

const named = (test: CodingTestCase) =>
  `${test.generate ? "Big test" : "Test"} "${test.name}":`;

const RELATIVE_IMPORT =
  /(?:\brequire\s*\(|\bimport\s*\(|\bfrom|\bimport)\s*["'`](\.{1,2}\/[^"'`]*)["'`]/g;
const bare = (file: string) =>
  file.replace(/\.[mc]?[jt]sx?$/, "").replace(/\/index$/, "");

/**
 * Starter files that import a generator: it is not there when learner code runs,
 * and not among the files a learner's device gets.
 */
function generatorImports(content: CodingContent, generators: Set<string>) {
  return content.starterFiles
    .filter((file) => !generators.has(file.path))
    .flatMap((file) =>
      [...file.content.matchAll(RELATIVE_IMPORT)].flatMap(([, specifier]) => {
        const target = path.posix.join(
          path.posix.dirname(file.path),
          specifier!,
        );
        const found = [...generators].find(
          (generator) => bare(generator) === bare(target),
        );
        return found ? [{ file: file.path, generator: found }] : [];
      }),
    );
}

/** What is wrong before anything is run. */
export function setupProblems(
  kind: CodingExerciseKind,
  content: CodingContent,
): string[] {
  const big = generatedCases(content);
  if (big.length === 0) return [];
  if (kind !== "function")
    return [
      `${named(big[0]!)} big tests work only in a JavaScript function lab.`,
    ];
  const problems: string[] = [];
  if (!content.slowSolutionFiles?.some((file) => file.content.trim()))
    problems.push(
      `${named(big[0]!)} write a slow answer, a right but slow one that runs out of time on it.`,
    );
  const hidden = new Set(
    content.starterFiles.filter((file) => file.hidden).map((file) => file.path),
  );
  for (const test of big) {
    if (!hidden.has(test.generate!.file))
      problems.push(
        `${named(test)} ${test.generate!.file} is not one of this lab's hidden files.`,
      );
  }
  const generators = new Set(big.map((test) => test.generate!.file));
  for (const found of generatorImports(content, generators))
    problems.push(
      `${named(big[0]!)} ${found.file} imports ${found.generator}. Only the server has that file: move the shared code into another file.`,
    );
  return problems;
}

/**
 * The lab's own answer, run twice: it must pass every test, give the same
 * answer both times and stay under a third of each big test's limit (so "too
 * slow" never depends on a busy server).
 */
export function judgeSolutionRuns(
  cases: readonly CodingTestCase[],
  first: CheckReport,
  second: CheckReport,
) {
  const problems: string[] = [];
  const answers = new Map<string, StoredAnswer>();
  // A learner's submit is stopped at the suite's limit, start-up and all.
  const whole = Math.max(first.durationMs, second.durationMs);
  if (whole > SUITE_TIMEOUT_MS / 2)
    return {
      problems: [
        `Your answer's run over all the tests took ${(whole / 1000).toFixed(1)} s, and a learner's submit is stopped at ${SUITE_TIMEOUT_MS / 1000} s. Keep it under ${SUITE_TIMEOUT_MS / 2000} s: make the big tests smaller or use fewer.`,
      ],
      answers,
    };
  for (const test of cases) {
    const runs = [first, second].map((report) =>
      report.results.find((result) => result.id === test.id),
    );
    const failed = runs.find(
      (run) => !run?.passed || (test.generate && !run.output),
    );
    if (failed || runs.includes(undefined)) {
      problems.push(
        failed?.broken
          ? `${named(test)} ${failed.message}`
          : `${named(test)} your answer failed on the server. ${failed?.message ?? "It was not run."}`,
      );
      continue;
    }
    if (!test.generate) continue;
    const limit = test.timeoutMs ?? CODING_LIMITS.defaultTestTimeoutMs;
    const ms = Math.max(...runs.map((run) => run!.ms));
    const [one, two] = runs.map((run) => run!.output as StoredAnswer);
    if (ms * 3 > limit)
      problems.push(
        `${named(test)} your answer took ${ms} ms of the ${limit} ms limit. Keep it under a third: make the answer faster or the test smaller.`,
      );
    else if (canonicalJson(one) !== canonicalJson(two))
      problems.push(
        `${named(test)} two runs gave different answers. The input must depend only on the seed and size (no random numbers or dates).`,
      );
    else if (test.compare === "approx" && "hash" in one!)
      problems.push(
        `${named(test)} the answer is too long to keep for an approximate compare. Return a shorter answer or compare exactly.`,
      );
    else answers.set(test.id, one!);
  }
  return { problems, answers };
}

/** The slow answer: right wherever it finishes, and too slow somewhere. */
export function judgeSlowRun(
  cases: readonly CodingTestCase[],
  report: CheckReport,
): string[] {
  const big = cases.filter((test) => test.generate);
  const run = (test: CodingTestCase) =>
    report.results.find((result) => result.id === test.id);
  const wrong = big.filter((test) => run(test)?.message === WRONG_BIG);
  if (wrong.length > 0)
    return wrong.map(
      (test) =>
        `${named(test)} the slow answer gave a wrong answer. It must be right, only slow.`,
    );
  const crashed = big.filter((test) => run(test)?.message === CRASH_BIG);
  if (crashed.length > 0)
    return crashed.map(
      (test) =>
        `${named(test)} the slow answer stopped with an error. It must be right, only slow.`,
    );
  if (big.some((test) => run(test)?.timedOut)) return [];
  return [
    `${named(big[0]!)} the slow answer never ran out of time. Make this test bigger.`,
  ];
}
