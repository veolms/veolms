import type { CheckReport } from "@veolms/code-checker";

import type { AttemptStatus, ServerResult } from "./attempts.ts";
import { checkRow, plainWords } from "./check-rows.ts";
import { jumpTarget } from "./jump-target.ts";
import { changedLines } from "./pretty.ts";

const WIDTH = 60;
const green = (s: string) => `\u001b[32m${s}\u001b[0m`;
const red = (s: string) => `\u001b[31m${s}\u001b[0m`;
const white = (s: string) => `\u001b[1;37m${s}\u001b[0m`;
const dim = (s: string) => `\u001b[2m${s}\u001b[0m`;

/** One value under its label: beside it when short, else each part on its own line below. */
function valueLines(
  label: string,
  value: string,
  other: string,
  color: (s: string) => string,
): string[] {
  const lines = changedLines(value, other).map((l) =>
    l.changed ? color(l.text) : l.text,
  );
  return lines.length === 1
    ? [`    ${label}  ${lines[0]}`]
    : [`    ${label.trimEnd()}`, ...lines.map((l) => `      ${l}`)];
}

export function formatChecklist(input: {
  /** Left out when only some checks were run: that is no attempt. */
  attempt?: number;
  report: CheckReport;
  files: string[];
  /** The suite's showHiddenInputs: hidden checks show expected/got only when true. */
  showHiddenInputs: boolean;
  /** Where a check with no file of its own points; left out, only listed files link. */
  jump?: { entry: string; entryLine?: number };
  mac?: boolean;
}): string[] {
  const { results } = input.report;
  const passed = results.filter((r) => r.passed).length;
  const head = `${passed} of ${results.length} ${results.length === 1 ? "check" : "checks"} passed${input.attempt === undefined ? "" : ` (attempt ${input.attempt})`}`;
  const lines = [passed === results.length ? green(head) : white(head)];
  let linked = false;
  for (const r of results) {
    const ms = `${r.ms} ms`;
    const left = `${r.passed ? "✓" : "✗"} ${r.name}`;
    const pad = " ".repeat(Math.max(1, WIDTH - left.length - ms.length));
    lines.push(`${r.passed ? green("✓") : red("✗")} ${r.name}${pad}${dim(ms)}`);
    if (r.passed) continue;
    const show = !r.hidden || input.showHiddenInputs;
    const to = input.jump
      ? jumpTarget(r, { files: input.files, ...input.jump })
      : r.file && r.line !== undefined && input.files.includes(r.file)
        ? { file: r.file, line: r.line }
        : undefined;
    const loc = to ? `${to.file}:${to.line}` : "";
    linked ||= !!to;
    const row = checkRow(r, input.showHiddenInputs);
    if (row.want !== undefined) {
      const got = row.got ?? "nothing";
      const word = row.word ?? "Should be";
      lines.push(
        ...valueLines(word, row.want, got, green),
        ...valueLines("You got".padEnd(word.length), got, row.want, red),
      );
    } else if (show && r.message)
      lines.push(
        ...plainWords(r.message)
          .split(/\r?\n/)
          .map((l) => `    ${l}`),
      );
    if (loc) lines.push(`    ${loc}`);
    lines.push("");
  }
  if (linked) {
    const key = (input.mac ?? process.platform === "darwin") ? "Cmd" : "Ctrl";
    lines.push(dim(`${key}+click a file:line to open it.`));
  }
  return lines;
}

const major = (v: string) => /^v?(\d+)/.exec(v.trim())?.[1];
const vOf = (v: string) => `v${v.trim().replace(/^v/, "")}`;

/** A different Node.js major version can explain a different result. */
export function versionLine(
  name: string,
  mine?: string,
  theirs?: string | null,
): string | undefined {
  if (!mine || !theirs || major(mine) === major(theirs)) return undefined;
  return `Node.js ${vOf(mine)} on your computer gave a different result from ${name}'s (${vOf(theirs)}).`;
}

/** What the server's answer means for the learner, as terminal lines (the Copy table's texts). */
export function verdictLines(input: {
  status: AttemptStatus;
  /** FLAVOUR.displayName. */
  name: string;
  /** The learner's own computer passed every check. */
  localPassed: boolean;
  attempt: number;
  files: string[];
  showHiddenInputs: boolean;
  server?: ServerResult;
  /** The learner's `node -v`, when known. */
  localNode?: string;
}): string[] {
  const { name, server } = input;
  switch (input.status) {
    case "waiting":
      return [
        input.localPassed
          ? `Passed on your computer. It is sent to ${name} when you are back online.`
          : "Waiting to send. It is sent when you are back online.",
      ];
    case "checking":
      return [
        input.localPassed
          ? `Passed on your computer. ${name} is checking…`
          : `${name} is checking…`,
      ];
    case "confirmed": {
      // Only a pass the server agrees with is "confirmed"; an agreed fail is just a fail.
      const passed = server
        ? server.total > 0 && server.passed === server.total
        : input.localPassed;
      if (!passed) return [];
      // "Confirmed" says the server ran the checks itself; a pass it only took on trust is just saved.
      return [server?.rerun ? `Confirmed by ${name}` : `Saved on ${name}`];
    }
    case "different": {
      const lines = [`${name} got a different result`];
      if (server)
        lines.push(
          ...formatChecklist({
            attempt: input.attempt,
            report: { durationMs: 0, results: server.results },
            files: input.files,
            showHiddenInputs: input.showHiddenInputs,
          }),
        );
      const version = versionLine(name, input.localNode, server?.nodeVersion);
      if (version) lines.push(version);
      return lines;
    }
    case "not-checked":
      return [`${name} could not check this attempt. Press Run again.`];
    case "local":
      return [];
  }
}
