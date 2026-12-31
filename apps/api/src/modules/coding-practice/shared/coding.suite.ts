import crypto from "node:crypto";
import { canonicalJson } from "@veolms/code-checker";
import type {
  CodingEntry,
  CodingExerciseKind,
  CodingLanguage,
  CodingFile,
  CodingHint,
  CodingSettings,
  CodingTests,
} from "@veolms/contracts";

/** Everything a version holds besides its number and dates. */
export interface CodingContent {
  statement: string;
  starterFiles: CodingFile[];
  solutionFiles: CodingFile[];
  entry: CodingEntry;
  tests: CodingTests;
  hints: CodingHint[];
  settings: CodingSettings;
  /** How the answer works (Markdown). Not part of grading. */
  editorial: string;
  /** The right but slow answer a lab with big tests needs. Not part of grading. */
  slowSolutionFiles?: CodingFile[];
}

/** Settings every version starts with (older rows lack the newer keys). */
export const DEFAULT_CODING_SETTINGS: CodingSettings = {
  mocks: [],
  bestOnDesktop: false,
  showHiddenInputs: false,
  mode: "practice",
  timeLimitMinutes: null,
};

/**
 * The fingerprint of what grading depends on: the kind, the entry, the
 * tests, the files the tests rely on and the mocked network. A submission
 * sends back the fingerprint it was graded with, so one graded against an
 * older or edited suite is refused.
 */
export function suiteHash(kind: CodingExerciseKind, content: CodingContent) {
  const supportFiles = content.starterFiles
    .filter((file) => file.hidden)
    .map((file) => ({ path: file.path, content: file.content }));
  return crypto
    .createHash("sha256")
    .update(
      canonicalJson({
        kind,
        entry: content.entry,
        tests: content.tests,
        supportFiles,
        mocks: content.settings.mocks,
      }),
    )
    .digest("hex");
}

/** The ids of the tests a submission must report, in suite order. */
export function expectedTests(tests: CodingTests) {
  return tests.format === "cases"
    ? tests.cases.map((test) => ({
        id: test.id,
        name: test.name,
        hidden: test.hidden,
      }))
    : tests.tests;
}

/** The tests a learner's own run reports: only our server runs generated cases. */
export function clientTests(tests: CodingTests) {
  if (tests.format !== "cases") return expectedTests(tests);
  return expectedTests({
    ...tests,
    cases: tests.cases.filter((test) => !test.generate),
  });
}

/**
 * The hidden files a learner's device gets to run the tests: all but the
 * generators, which would show how a big input is built.
 */
export function learnerSupportFiles(
  content: Pick<CodingContent, "starterFiles" | "tests">,
) {
  const generators = new Set(
    content.tests.format === "cases"
      ? content.tests.cases.flatMap((test) => test.generate?.file ?? [])
      : [],
  );
  return content.starterFiles.filter(
    (file) => file.hidden && !generators.has(file.path),
  );
}

/** The tests without the stored answers, which never leave the server. */
export function withoutAnswers(tests: CodingTests): CodingTests {
  if (tests.format !== "cases") return tests;
  return {
    ...tests,
    cases: tests.cases.map(({ answer: _answer, ...test }) => test),
  };
}

/**
 * A learner's tests: generated cases are left out and named in `serverCases`,
 * a key that is only there when it has some (older extensions parse strictly).
 */
export function learnerTests(tests: CodingTests) {
  if (tests.format !== "cases" || !tests.cases.some((test) => test.generate))
    return { tests };
  return {
    tests: { ...tests, cases: tests.cases.filter((test) => !test.generate) },
    serverCases: tests.cases
      .filter((test) => test.generate)
      .map(({ id, name }) => ({ id, name })),
  };
}

/** Whether the author wrote any tests (practice without tests is allowed). */
export function hasTests(tests: CodingTests) {
  return tests.format === "cases"
    ? tests.cases.length > 0
    : tests.source.trim().length > 0;
}

export function totalBytes(files: readonly CodingFile[]) {
  return files.reduce(
    (sum, file) => sum + Buffer.byteLength(file.content, "utf8"),
    0,
  );
}

/** What each kind's tests look like. */
export function testsFormatFor(kind: CodingExerciseKind) {
  return kind === "function" ? "cases" : "script";
}

/**
 * A blank exercise to start from, per kind and language. Only a React
 * component starts with code: the runner renders the file's default export.
 */
export function templateFor(
  kind: CodingExerciseKind,
  language: CodingLanguage = "javascript",
): CodingContent {
  const ts = language === "typescript";
  const settings: CodingSettings = { ...DEFAULT_CODING_SETTINGS };
  const empty = {
    statement: "",
    solutionFiles: [],
    hints: [],
    settings,
    editorial: "",
  };
  const script: CodingTests = { format: "script", source: "", tests: [] };
  if (kind === "function" || kind === "node") {
    const file = ts ? "index.ts" : "index.js";
    return {
      ...empty,
      starterFiles: [{ path: file, content: "" }],
      entry: { file },
      tests: kind === "function" ? { format: "cases", cases: [] } : script,
    };
  }
  if (kind === "web")
    return {
      ...empty,
      starterFiles: [
        { path: "index.html", content: "" },
        { path: "style.css", content: "" },
        { path: ts ? "script.ts" : "script.js", content: "" },
      ],
      entry: { file: "index.html" },
      tests: script,
    };
  const file = ts ? "App.tsx" : "App.jsx";
  return {
    ...empty,
    starterFiles: [
      {
        path: file,
        content: "export default function App() {\n  return <div></div>;\n}\n",
      },
    ],
    entry: { file },
    tests: script,
  };
}
