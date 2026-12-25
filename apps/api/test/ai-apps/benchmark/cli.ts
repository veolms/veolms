/**
 * Runs the quality benchmark with a real AI: see README.md. It costs money,
 * so without `--yes` it only says how much at most.
 */
// In this order: the API reads its settings once, when it is loaded.
import "./env.ts";
import "../../flows/setup/mcp-env.ts";
import { FLOW_DATABASE_URL } from "../../flows/setup/flow-env.ts";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { ratingPage, readMarks, samplePapers, type Paper } from "./blind.ts";
import { readCases, sampleCases, seedCases } from "./cases.ts";
import { RUBRIC_VERSION } from "./judge.ts";
import { benchmarkReport, type About } from "./report.ts";
import { plannedRuns, runBenchmark, type Entry } from "./run.ts";
import { KINDS, WAYS, type Kind, type Way } from "./ways.ts";

const { values } = parseArgs({
  options: {
    yes: { type: "boolean", default: false },
    /** Only makes the report and the rating page again. */
    report: { type: "boolean", default: false },
    /** Lectures, with commas; all of them when left out. */
    only: { type: "string" },
    kinds: { type: "string", default: "quiz" },
    ways: { type: "string", default: "A,B,C,D" },
    model: { type: "string", default: "sonnet" },
    judge: { type: "string", default: "opus" },
    /** Dollars at which one draft, or one judgement, is stopped. */
    "max-usd": { type: "string", default: "1" },
    /** Lectures of each kind on the rating page. */
    sample: { type: "string", default: "2" },
    out: { type: "string", default: "ai-benchmark" },
    /** Another `claude` program. */
    claude: { type: "string", default: "claude" },
  },
});

function stop(message: string): never {
  console.error(message);
  process.exit(1);
}
const chosen = <Name extends string>(
  text: string,
  names: readonly Name[],
  what: string,
): Name[] => {
  const wanted = text.split(",");
  const unknown = wanted.filter((one) => !names.includes(one as Name));
  if (unknown.length > 0)
    stop(
      `There is no ${what} ${unknown.join(", ")}. There are: ${names.join(", ")}.`,
    );
  return names.filter((name) => wanted.includes(name));
};

const file = (name: string) => path.join(values.out, name);
interface Kept {
  about: About;
  entries: Entry[];
}
const kept = existsSync(file("results.json"))
  ? (JSON.parse(readFileSync(file("results.json"), "utf8")) as Kept)
  : null;

function writeReport({ about, entries }: Kept) {
  const papers = existsSync(file("key.json"))
    ? (JSON.parse(readFileSync(file("key.json"), "utf8")) as Paper[])
    : [];
  const marks = existsSync(file("marks.txt"))
    ? readMarks(readFileSync(file("marks.txt"), "utf8"), papers)
    : {};
  writeFileSync(file("report.md"), benchmarkReport(entries, about, marks));
}
/** Once: marks belong to the page they were given on. */
function writePage({ entries }: Kept) {
  if (existsSync(file("key.json"))) return;
  const papers = samplePapers(entries, Number(values.sample));
  if (papers.length === 0) return;
  writeFileSync(file("key.json"), JSON.stringify(papers));
  writeFileSync(file("rate-these.html"), ratingPage(papers));
}

if (values.report) {
  if (!kept) stop(`There are no results in ${values.out}.`);
  writePage(kept);
  writeReport(kept);
  console.info(`The report: ${file("report.md")}`);
  process.exit(0);
}

const maxUsd = Number(values["max-usd"]);
if (!(maxUsd > 0)) stop("--max-usd is a number of dollars above 0.");
const folder = process.env.VEO_AI_LECTURES_DIR;
const all = folder ? readCases(folder) : sampleCases();
const ids = all.map((one) => one.id);
const only = chosen(values.only ?? ids.join(), ids, "lecture");
const cases = all.filter((one) => only.includes(one.id));
const kinds = chosen(values.kinds, Object.keys(KINDS) as Kind[], "kind");
const ways = chosen(values.ways, Object.keys(WAYS) as Way[], "way");

const about: About = {
  writer: `Claude Code (${values.model})`,
  judge: `Claude Code (${values.judge})`,
  rubric: RUBRIC_VERSION,
  commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: import.meta.dirname,
    encoding: "utf8",
  }).trim(),
  date: new Date().toISOString().slice(0, 10),
};
if (
  kept &&
  (["writer", "judge", "rubric"] as const).some(
    (name) => kept.about[name] !== about[name],
  )
)
  stop(
    `${values.out} holds results of another AI or rubric (${kept.about.writer}, ${kept.about.judge}, ${kept.about.rubric}). Name another folder with --out.`,
  );
const done: Kept = { about, entries: kept?.entries ?? [] };
const left = plannedRuns(cases, kinds, ways).filter(
  (run) => !done.entries.some((entry) => entry.id === run.id),
);

if (!values.yes) {
  // The judge is asked twice at most, and only about lectures worth it.
  const judged = left.filter((run) => run.worthADraft).length;
  console.info(
    `${left.length} drafts of ${cases.length} ${folder ? "real" : "made-up"} lectures by Claude Code (${values.model}), judged by ${values.judge}.
At the API's price they cost at most $${((left.length + 2 * judged) * maxUsd).toFixed(2)}: each draft and each judgement is stopped at $${maxUsd.toFixed(2)}, and most need far less.
On a Claude subscription they count towards its limits.
Nothing was started. Add --yes to run them.`,
  );
  process.exit(0);
}

// A run rebuilds this database.
const { rebuildTestDatabase } =
  await import("../../flows/setup/flow-database.ts");
await rebuildTestDatabase(FLOW_DATABASE_URL);
const { startFlowApp } = await import("../../flows/setup/flow-app.ts");
const { startMcp } = await import("../../flows/setup/flow-mcp.ts");
const { shareSummaries } = await import("../seed.ts");
const { claudeCode } = await import("../claude-code.ts");

const flow = await startFlowApp({ logErrors: true });
const mcp = await startMcp(flow);
await shareSummaries(flow, mcp.admin);
const person = await mcp.connected("benchteacher", "instructor");
const find = await seedCases(flow, person.userId, cases);
mkdirSync(values.out, { recursive: true });
const app = (model: string) =>
  claudeCode({ model, maxUsd, program: values.claude });
await runBenchmark({
  ...{ flow, person, find, cases, kinds, ways },
  address: mcp.address,
  writer: app(values.model),
  judge: app(values.judge),
  have: done.entries,
  onDone: async (entry) => {
    done.entries.push(entry);
    // After each draft: a run that is stopped halfway was paid all the same.
    writeFileSync(file("results.json"), JSON.stringify(done));
    writeReport(done);
    const trouble = entry.run.error ?? entry.judgeError;
    console.info(
      `${entry.id}: ${entry.input ? "a draft" : "no draft"}${trouble ? ` (${trouble})` : ""}`,
    );
  },
});
writePage(done);
writeReport(done);
console.info(
  `The report: ${file("report.md")}. To rate drafts blind: ${file("rate-these.html")}`,
);
await mcp.close();
await flow.close();
