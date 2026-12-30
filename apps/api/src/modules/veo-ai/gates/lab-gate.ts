/** The lab gate: what a drafted lab needs, and that it keeps its answer. */
import type { VeoAiLabDraft } from "@veolms/contracts";
import { publishProblems } from "../../coding-practice/authoring/authoring.service.ts";
import {
  DEFAULT_CODING_SETTINGS,
  hasTests,
} from "../../coding-practice/shared/coding.suite.ts";
import type { TranscriptLine } from "../context/transcript.ts";
import type { GateIssue, GateResult } from "./gate.ts";
import { checkSources } from "./sources.ts";

export const MIN_TESTS = 3;
export type LabDraft = Pick<
  VeoAiLabDraft,
  | "kind"
  | "statement"
  | "starterFiles"
  | "solutionFiles"
  | "entry"
  | "tests"
  | "hints"
  | "editorial"
  | "steps"
>;

/** The same code whatever its spaces. */
const squeeze = (text: string) => text.replace(/\s+/gu, "");
/** The same lines, however indented: spaces inside a line can matter. */
const linesOf = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
/** Shorter code than this may stand in a text by chance. */
const MIN_ANSWER_CHARS = 20;

const testsIn = (tests: LabDraft["tests"]) =>
  tests.format === "cases"
    ? tests.cases.map((test) => test.hidden)
    : [...tests.source.matchAll(/\btest(\.hidden)?\s*\(/gu)].map(
        (found) => found[1] !== undefined,
      );

export function checkLabDraft(
  lab: LabDraft,
  transcript: readonly TranscriptLine[],
  withoutTranscript = false,
): GateResult {
  const errors: string[] = publishProblems(lab.kind, {
    ...lab,
    settings: DEFAULT_CODING_SETTINGS,
  });
  if (!hasTests(lab.tests))
    errors.push("The lab has no tests: nobody could tell a right answer.");
  if (lab.solutionFiles.length === 0)
    errors.push("The lab has no answer files (solutionFiles).");

  const starters = new Map(
    lab.starterFiles.map((file) => [file.path, linesOf(file.content)]),
  );
  const answers = lab.solutionFiles.filter(
    (file) =>
      !lab.starterFiles.some((one) => one.path === file.path && one.readOnly),
  );
  const given = (file: { path: string; content: string }) =>
    starters.get(file.path) === linesOf(file.content);
  // Also when the starter that holds it is read only.
  const toWrite = answers.length > 0 ? answers : lab.solutionFiles;
  if (toWrite.length > 0 && toWrite.every(given))
    errors.push("The starter files already hold the answer.");
  // A file the learner is given is no answer.
  const secret = answers.filter((file) => !given(file));
  const holdsAnswer = (text: string) =>
    secret.some((file) => {
      const answer = squeeze(file.content);
      return (
        answer.length >= MIN_ANSWER_CHARS && squeeze(text).includes(answer)
      );
    });
  if (holdsAnswer(lab.statement))
    errors.push("The problem statement gives the whole answer away.");
  lab.hints.forEach((hint, index) => {
    if (holdsAnswer(hint.body))
      errors.push(`Hint ${index + 1} gives the whole answer away.`);
  });

  const warnings: string[] = [];
  const hidden = testsIn(lab.tests);
  if (hasTests(lab.tests)) {
    if (hidden.length < MIN_TESTS)
      warnings.push(
        `Only ${hidden.length} test(s): ${MIN_TESTS} or more catch wrong answers.`,
      );
    if (!hidden.includes(true))
      warnings.push(
        "No hidden test: an answer written only for the shown tests passes.",
      );
  }
  if (lab.hints.length === 0)
    warnings.push("There is no hint for who is stuck.");

  const whole = (message: string): GateIssue => ({ index: null, message });
  const steps = lab.steps.length ? lab.steps : [{ name: "The lab" }];
  const all = [
    ...checkSources(
      steps.map((step, index) => ({
        index,
        name: lab.steps.length ? `The step "${step.name}"` : step.name,
        source: "source" in step ? step.source : undefined,
      })),
      transcript,
      withoutTranscript,
    ),
    ...errors.map(whole),
  ];
  return { ok: all.length === 0, errors: all, warnings: warnings.map(whole) };
}
