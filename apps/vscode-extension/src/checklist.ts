import type { CheckReport } from "@veolms/code-checker";

const WIDTH = 60;
const green = (s: string) => `\u001b[32m${s}\u001b[0m`;
const red = (s: string) => `\u001b[31m${s}\u001b[0m`;
const white = (s: string) => `\u001b[1;37m${s}\u001b[0m`;
const dim = (s: string) => `\u001b[2m${s}\u001b[0m`;

export function formatChecklist(input: {
  attempt: number;
  report: CheckReport;
  files: string[];
  /** The suite's showHiddenInputs: hidden checks show expected/got only when true. */
  showHiddenInputs: boolean;
}): string[] {
  const { results } = input.report;
  const passed = results.filter((r) => r.passed).length;
  const head = `Attempt ${input.attempt} · ${passed} of ${results.length} checks passed`;
  const lines = [passed === results.length ? green(head) : white(head)];
  for (const r of results) {
    const ms = `${r.ms} ms`;
    const left = `${r.passed ? "✓" : "✗"} ${r.name}`;
    const pad = " ".repeat(Math.max(1, WIDTH - left.length - ms.length));
    lines.push(`${r.passed ? green("✓") : red("✗")} ${r.name}${pad}${dim(ms)}`);
    if (r.passed) continue;
    const show = !r.hidden || input.showHiddenInputs;
    const loc =
      r.file && r.line !== undefined && input.files.includes(r.file)
        ? `${r.file}:${r.line}`
        : "";
    // shortcut: CheckResult has expected/actual strings; no expected means the message carries the detail.
    const detail =
      show && r.expected !== undefined
        ? `expected  ${r.expected}   got  ${r.actual ?? ""}`
        : show
          ? (r.message ?? "")
          : "";
    const row = [detail, loc].filter(Boolean).join("   ");
    if (row) lines.push(`    ${row}`);
  }
  return lines;
}
