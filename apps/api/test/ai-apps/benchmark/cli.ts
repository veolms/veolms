/**
 * Runs the quality benchmark with a real AI: see README.md. It costs money,
 * so without `--yes` it only says how much at most.
 */
// In this order: the API reads its settings once, when it is loaded.
import "./env.ts";
import "../../flows/setup/mcp-env.ts";
import { FLOW_DATABASE_URL } from "../../flows/setup/flow-env.ts";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { ratingPage, readMarks, samplePapers, type Sample } from "./blind.ts";
import { readCases, sampleCases, seedCases } from "./cases.ts";
import { RUBRIC_VERSION } from "./judge.ts";
import { benchmarkReport, type About } from "./report.ts";
import {
  NOT_YET,
  isDone,
  plannedRuns,
  runBenchmark,
  type Entry,
} from "./run.ts";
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
function read<Content>(name: string): Content | null {
  if (!existsSync(file(name))) return null;
  try {
    return JSON.parse(readFileSync(file(name), "utf8")) as Content;
  } catch {
    return stop(`${file(name)} cannot be read: it is not whole.`);
  }
}
/** Whole or not at all: these results were paid. */
function write(name: string, text: string) {
  writeFileSync(file(`${name}.new`), text);
  renameSync(file(`${name}.new`), file(name));
}
const kept = read<Kept>("results.json");

function writeReport({ about, entries }: Kept) {
  const sample = read<Sample>("key.json");
  let marks: Record<string, number> = {};
  if (sample && existsSync(file("marks.txt"))) {
    try {
      marks = readMarks(readFileSync(file("marks.txt"), "utf8"), sample);
    } catch (error) {
      stop(`${file("marks.txt")}: ${(error as Error).message}`);
    }
    const without = sample.papers.filter((paper) => !(paper.id in marks));
    if (without.length > 0)
      console.info(
        `These drafts have no mark: ${without.map((paper) => paper.code).join(", ")}.`,
      );
  }
  write("report.md", benchmarkReport(entries, about, marks));
}
/** Marks belong to the page they were given on: with marks it stays. */
function writePage({ entries }: Kept) {
  if (existsSync(file("marks.txt"))) return;
  const sample = samplePapers(entries, Number(values.sample));
  if (sample.papers.length === 0) return;
  write("key.json", JSON.stringify(sample));
  write("rate-these.html", ratingPage(sample));
}

if (values.report) {
  if (!kept) stop(`There are no results in ${values.out}.`);
  if (!existsSync(file("key.json"))) writePage(kept);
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
  (run) => !isDone(done.entries, run.id),
);

if (!values.yes) {
  // The judge is asked twice at most, and only about lectures worth it.
  const judged = left.filter((run) => run.worthADraft).length;
  const drafts = left.filter(
    (run) => !done.entries.some((entry) => entry.id === run.id && entry.input),
  ).length;
  console.info(
    `${drafts} drafts of ${cases.length} ${folder ? "real" : "made-up"} lectures by Claude Code (${values.model}), judged by ${values.judge}.
At the API's price they cost at most about $${((drafts + 2 * judged) * maxUsd).toFixed(2)}: each draft and each judgement is stopped at $${maxUsd.toFixed(2)}, and most need far less. The program itself watches that limit and may finish its last answer above it.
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
// All of them, whatever is chosen: their places say what was taught before.
const find = await seedCases(flow, person.userId, all);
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
    entry.commit ??= about.commit;
    const at = done.entries.findIndex((one) => one.id === entry.id);
    done.entries.splice(at < 0 ? done.entries.length : at, 1, entry);
    // At once: a run that is stopped halfway was paid all the same.
    write("results.json", JSON.stringify(done));
    writeReport(done);
    if (entry.judgeError === NOT_YET) return;
    const trouble = entry.run.error ?? entry.judgeError;
    console.info(
      `${entry.id}: ${entry.input ? "a draft" : "no draft"}${trouble ? ` (${trouble})` : ""}`,
    );
  },
});
writePage(done);
writeReport(done);
if (left.some((run) => !isDone(done.entries, run.id)))
  console.info(
    "Not all of it is done. Start it again with the same options: what is done is not paid again.",
  );
console.info(
  existsSync(file("rate-these.html"))
    ? `The report: ${file("report.md")}. To rate drafts blind: ${file("rate-these.html")}`
    : `The report: ${file("report.md")}. No lecture has two drafts to rate side by side.`,
);
await mcp.close();
await flow.close();
