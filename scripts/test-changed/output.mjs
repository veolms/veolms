// Short screen output for agents, and the longer plan.md for people.
const MAX_MESSAGE_LINES = 8; // + 1 location line + 1 log line = 10 per failure
const MAX_FAILURES_SHOWN = 5;

const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function notes(selection) {
  const lines = [];
  if (selection.runAll)
    lines.push(`Run everything because: ${selection.runAllReasons.join(", ")}`);
  if (selection.ruleMissing.length > 0) {
    lines.push(
      `Used by the whole API, ran all flow tests: ${selection.ruleMissing.join(", ")}`,
    );
  }
  if (selection.notCoveredByJourney.length > 0) {
    lines.push(
      `Not covered by any browser test: ${selection.notCoveredByJourney.join(", ")}`,
    );
  }
  return lines;
}

function failureBlock(failure, log) {
  const where = failure.file
    ? `${failure.file}${failure.line ? `:${failure.line}` : ""}  `
    : "";
  const message = String(failure.message ?? "")
    .split("\n")
    .filter((l) => l.trim() !== "")
    .slice(0, MAX_MESSAGE_LINES);
  return [
    `  ${where}${failure.name}`,
    ...message.map((l) => `    ${l.trim()}`),
    `  log: ${log}`,
  ];
}

export function formatScreen(selection, results, runDir, changedCount) {
  const unit = selection.apiUnit.length + selection.packageUnit.length;
  if (
    unit + selection.flows.length + selection.journeys.length === 0 &&
    !selection.runAll
  ) {
    const quiet = selection.noTestsNeeded.length;
    const why =
      quiet === changedCount
        ? `${count(quiet, "file")} need no tests`
        : `${count(changedCount, "file")} changed: ${quiet} ${quiet === 1 ? "needs" : "need"} no tests, ${changedCount - quiet} used by no test`;
    return [`test:changed  nothing to test (${why})`, ...notes(selection)].join(
      "\n",
    );
  }
  const lines = [
    `test:changed  ${count(changedCount, "file")} changed -> ${unit} unit, ${selection.flows.length} flow, ` +
      `${selection.journeys.length} journey  (plan: ${runDir}/plan.md)`,
  ];
  for (const r of results) {
    const seconds = `${r.seconds.toFixed(1)}s`;
    if (r.ok) {
      lines.push(`PASS ${r.group} ${count(r.files.length, "file")} ${seconds}`);
      continue;
    }
    // f.test is the test file to run again; f.file may be a helper two journeys share.
    const failedFiles = new Set(
      r.failures.map((f) => f.test ?? f.file ?? f.name),
    ).size;
    const summary = r.stopped
      ? `hung, all ${count(r.files.length, "file")} run again next time`
      : `${failedFiles} of ${count(r.files.length, "file")}`;
    lines.push(`FAIL ${r.group} ${summary} ${seconds}`);
    for (const failure of r.failures.slice(0, MAX_FAILURES_SHOWN))
      lines.push(...failureBlock(failure, r.log));
    if (r.failures.length > MAX_FAILURES_SHOWN) {
      lines.push(
        `  ... and ${r.failures.length - MAX_FAILURES_SHOWN} more failures in ${r.log}`,
      );
    }
  }
  return [...lines, ...notes(selection)].join("\n");
}

export function formatPlan(selection, changed) {
  const tests = [
    ...selection.apiUnit,
    ...selection.packageUnit,
    ...selection.flows,
    ...selection.journeys,
  ];
  const out = ["# test:changed plan", "", "## Changed files", ""];
  out.push(...changed.map((c) => `- ${c.status} ${c.path}`), "");
  if (selection.runAll)
    out.push(
      "## Run everything because",
      "",
      ...selection.runAllReasons.map((r) => `- ${r}`),
      "",
    );
  out.push("## Tests and why", "");
  for (const t of tests) {
    const why =
      selection.reasons.get(t) ??
      (selection.runAll ? ["running everything"] : []);
    out.push(`- \`${t}\``, ...why.map((w) => `  - ${w}`));
  }
  const section = (title, files) =>
    files.length > 0
      ? ["", `## ${title}`, "", ...files.map((f) => `- ${f}`)]
      : [];
  out.push(
    ...section(
      "Used by the whole API (ran all flow tests)",
      selection.ruleMissing,
    ),
    ...section(
      "Not covered by any browser test",
      selection.notCoveredByJourney,
    ),
    ...section("No tests needed", selection.noTestsNeeded),
  );
  return `${out.join("\n")}\n`;
}
