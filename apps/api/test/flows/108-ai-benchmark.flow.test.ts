/**
 * The quality benchmark (test/ai-apps/benchmark), proven without any real
 * AI: a stand-in writes and another one judges. A real run costs money and
 * is started by hand.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { sql } from "kysely";

import { startFlowApp } from "./setup/flow-app.ts";
import { startMcp } from "./setup/flow-mcp.ts";
import { done, judge, writer } from "./setup/benchmark-stand-ins.ts";
import {
  ratingPage,
  readMarks,
  samplePapers,
} from "../ai-apps/benchmark/blind.ts";
import { benchmarkReport } from "../ai-apps/benchmark/report.ts";
import {
  plannedRuns,
  runBenchmark,
  type Entry,
} from "../ai-apps/benchmark/run.ts";
import { claudeCode } from "../ai-apps/claude-code.ts";
import {
  readCases,
  sampleCases,
  seedCases,
} from "../ai-apps/benchmark/cases.ts";
import {
  requestFor,
  shapeFor,
  type Kind,
  type Way,
} from "../ai-apps/benchmark/ways.ts";
import { changedTables, fingerprint } from "../ai-apps/changes.ts";
import { startRecorder } from "../ai-apps/recorder.ts";
import { shareSummaries } from "../ai-apps/seed.ts";

const flow = await startFlowApp();
const mcp = await startMcp(flow);
await shareSummaries(flow, mcp.admin);
const teacher = await mcp.connected("benchteacher", "instructor");
const cases = sampleCases();
const find = await seedCases(flow, teacher.userId, cases);
const loop = cases.find((one) => one.id === "event-loop")!;
const at = find("event-loop", "sample");

/** What an app sees that is given one of the ways. */
async function seenBy(way: Way) {
  const material = (await teacher.call("get_lecture_material", { ...at })).text;
  const recorder = await startRecorder(
    mcp.address,
    shapeFor(way, { title: loop.title, material }),
  );
  const client = new Client({ name: "flow", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(recorder.url), {
      requestInit: { headers: { authorization: `Bearer ${teacher.key}` } },
    }),
  );
  const call = async (name: string, args: Record<string, unknown>) => {
    const answer = await client.callTool({ name, arguments: args });
    return (answer.content as { text: string }[])[0]!.text;
  };
  let lecture = "";
  for (let from: number | undefined = 0; from !== undefined;) {
    const part = await call("get_lecture_material", { ...at, from });
    lecture += part;
    const cut = /"from": (\d+)\]$/u.exec(part);
    from = cut ? Number(cut[1]) : undefined;
  }
  const save = (questions: object[]) =>
    call("save_draft", { action: "quiz", input: { ...at, questions } });
  const seen = {
    guide: client.getInstructions()!,
    prompts: client.getServerCapabilities()?.prompts,
    tools: (await client.listTools()).tools.map((tool) => tool.name).sort(),
    lecture,
    confusing: await call("get_confusion_summary", { ...at }),
    rules: await call("get_house_standard", { kind: "quiz" }),
    help: await call("save_draft", {
      action: "help",
      input: { about: "quiz" },
    }),
    noTime: await save([
      {
        questionType: "true_false",
        prompt: "Is there one thread?",
        points: 1,
        options: [
          { text: "True", isCorrect: true },
          { text: "False", isCorrect: false },
        ],
      },
    ]),
    broken: await save([{ prompt: "?" }]),
    calls: recorder.take(),
  };
  await client.close();
  await recorder.close();
  return seen;
}

await test("each way shows the app what it should, and no more", async () => {
  const before = await fingerprint(flow.database);
  const NOTES = /what blocks the loop, and how to measure it/u;
  const LAST_WORDS = /47 milliseconds/u;
  const few = ["get_lecture_material", "save_draft"];

  const a = await seenBy("A");
  assert.match(a.lecture, /The event loop/u);
  assert.doesNotMatch(a.lecture, NOTES);
  assert.doesNotMatch(a.lecture, /transcript|libuv/iu);
  assert.deepEqual(a.tools, few);

  const b = await seenBy("B");
  assert.match(b.lecture, NOTES);
  assert.doesNotMatch(b.lecture, LAST_WORDS);
  assert.doesNotMatch(b.lecture, /transcript|What the teacher says/iu);

  const c = await seenBy("C");
  assert.match(c.lecture, NOTES);
  assert.match(c.lecture, LAST_WORDS);
  assert.deepEqual(c.tools, few);

  for (const one of [a, b, c]) {
    assert.match(one.confusing, /no tool of that name/u);
    assert.match(one.rules, /no tool of that name/u);
    assert.doesNotMatch(one.guide, /house|check_draft|confus/iu);
    assert.equal(one.prompts, undefined);
    assert.equal(one.noTime, '{"saved":true}');
  }
  // What the app does not hear is kept for the score.
  const kept = c.calls.filter((call) => call.name === "save_draft");
  assert.match(kept[1]!.serverSaid!, /which part of the video/u);

  const d = await seenBy("D");
  assert.match(d.lecture, LAST_WORDS);
  assert.match(d.confusing, /setImmediate/u);
  assert.match(d.rules, /source of truth|transcript/u);
  assert.match(d.guide, /check_draft/u);
  assert.match(d.noTime, /"saved":false.*which part of the video/u);
  assert.equal(d.tools.length, 5);

  for (const one of [a, b, c, d]) {
    assert.match(one.help, /questionType/u);
    // The shape of the input is told in every way.
    assert.match(one.broken, /VALIDATION_ERROR/u);
  }
  assert.deepEqual(changedTables(before, await fingerprint(flow.database)), []);
});

await test("the request is the same in every way", () => {
  const text = requestFor("quiz", "Timers", at);
  assert.match(text, /5 questions/u);
  assert.doesNotMatch(text, /transcript|notes|house|learners/iu);
});

await test("real lectures are read from a folder, and a broken one is named", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "lectures-"));
  const put = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), text);
  };
  const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nA timer waits.\n";
  try {
    assert.throws(() => readCases(folder), /no lectures/u);
    put(
      "timers/lecture.json",
      JSON.stringify({ title: "Timers", notes: "n", worthADraft: true }),
    );
    assert.throws(() => readCases(folder), /timers.*no transcript/u);
    put("timers/whisper.vtt", vtt);
    put("timers/elevenlabs.vtt", vtt);
    const [read] = readCases(folder);
    assert.deepEqual(Object.keys(read!.transcripts), ["elevenlabs", "whisper"]);
    assert.deepEqual(read!.transcripts.whisper, {
      title: "Timers",
      lines: [{ at: 1, text: "A timer waits." }],
      seconds: 4,
    });
    put("timers/whisper.vtt", "not a transcript");
    assert.throws(() => readCases(folder), /whisper\.vtt: nothing is said/u);
    put("timers/whisper.vtt", vtt);
    put("timers/lecture.json", '{"worthADraft":true}');
    assert.throws(() => readCases(folder), /lecture\.json.*title/su);
    put("timers/lecture.json", "{");
    assert.throws(() => readCases(folder), /lecture\.json: it is not JSON/u);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

const few = cases.filter((one) =>
  ["welcome", "event-loop", "streams"].includes(one.id),
);
const setup = {
  flow,
  address: mcp.address,
  person: teacher,
  find,
  cases: few,
  kinds: ["quiz", "note"] as Kind[],
  ways: ["A", "B", "C", "D"] as Way[],
};
const entries = await runBenchmark({ ...setup, writer, judge });
const entry = (caseId: string, kind: Kind, way: Way) =>
  entries.find(
    (one) => one.caseId === caseId && one.kind === kind && one.way === way,
  )!;

await test("every lecture is written up in every way, and scored", async () => {
  assert.equal(entries.length, 3 * 2 * 4);
  for (const kind of ["quiz", "note"] as const) {
    const [a, , c, d] = (["A", "B", "C", "D"] as const).map((way) =>
      entry("event-loop", kind, way),
    );
    assert.equal(a!.scores!.said, 0);
    assert.equal(a!.scores!.moment, null);
    assert.equal(c!.scores!.said, 1);
    // Told nothing, it never named its times; the checks of D asked for them.
    assert.equal(c!.scores!.moment, 0);
    assert.equal(d!.scores!.moment, 1);
    assert.equal(d!.scores!.choice, 1);
    assert.equal(d!.why, "It could ask more.");
    assert.deepEqual([d!.run.costUsd, d!.judgeCostUsd], [0.1, 0.3]);
  }
  // The welcome: left out by who read it. A draft of it is not judged.
  assert.equal(entry("welcome", "quiz", "A").scores!.choice, 0);
  assert.equal(entry("welcome", "quiz", "A").judgeCostUsd, 0);
  assert.equal(entry("welcome", "quiz", "D").scores!.choice, 1);
  assert.equal(entry("welcome", "quiz", "D").input, null);
});

await test("a writer or a judge that fails does not stop the run, and what is done is not done again", async () => {
  const kept: Entry[] = [];
  const again = await runBenchmark({
    ...setup,
    cases: few.filter((one) => one.id === "event-loop"),
    kinds: ["quiz"],
    writer: async (job) => {
      if (kept.length === 0) throw new Error("Not signed in.");
      return await writer(job);
    },
    judge: async () => done("Hm.", 0.3),
    have: [entry("event-loop", "quiz", "D")],
    onDone: async (one) => void kept.push(one),
  });
  assert.deepEqual(
    again.map((one) => one.way),
    ["A", "B", "C"],
  );
  assert.deepEqual(kept, again);
  const [a, b] = again;
  assert.deepEqual([a!.run.error, a!.scores], ["Not signed in.", null]);
  assert.match(b!.judgeError!, /no JSON/u);
  assert.equal(b!.scores!.passes, 1);
  assert.equal(b!.scores!.right, null);
  assert.equal(b!.judgeCostUsd, 0.6);
});

await test("a lecture with two transcripts is written up from each", () => {
  const two = { ...loop, transcripts: { elevenlabs: at, whisper: at } };
  const runs = plannedRuns([two as never], ["quiz"], ["A", "B", "C", "D"]);
  assert.deepEqual(
    runs.map((one) => one.id),
    [
      "event-loop/quiz/A/elevenlabs",
      "event-loop/quiz/B/elevenlabs",
      "event-loop/quiz/C/elevenlabs",
      "event-loop/quiz/C/whisper",
      "event-loop/quiz/D/elevenlabs",
      "event-loop/quiz/D/whisper",
    ],
  );
});

await test("the rating page hides which way made a draft, and the ratings find it again", () => {
  const papers = samplePapers(entries, 1);
  // One lecture for each kind, in all four ways.
  assert.equal(papers.length, 8);
  assert.equal(new Set(papers.map((one) => one.code)).size, 8);
  const page = ratingPage(papers);
  for (const { code } of papers) assert.ok(page.includes(code));
  assert.match(page, /Who made Node\.js\?/u);
  assert.doesNotMatch(
    page,
    /transcript|\/sample|event-loop|streams\/|8:15|37:50|\bway\b|quiz\/[A-D]|judge/iu,
  );
  // Sorted by nothing that tells: another draw has another order.
  const orders = Array.from({ length: 12 }, () =>
    samplePapers(entries, 1)
      .map((one) => one.id)
      .join(),
  );
  assert.ok(new Set(orders).size > 1);

  const [first, second] = papers;
  const marks = readMarks(
    `My marks\n${first!.code} 4 Good.\n${second!.code} 1\n`,
    papers,
  );
  assert.deepEqual(marks, { [first!.id]: 4, [second!.id]: 1 });
  assert.throws(() => readMarks("ZZ9 3", papers), /ZZ9/u);
  assert.throws(() => readMarks("nothing", papers), /no marks/u);
});

await test("what a draft says cannot run in the rating page", () => {
  const evil = structuredClone(entry("event-loop", "quiz", "D"));
  const [one] = (evil.input as { questions: { prompt: string }[] }).questions;
  one!.prompt =
    "<script>alert(1)</script> `<img src=x>`\n```js\nif (a < b) {}\n```";
  const page = ratingPage([
    { code: "A1", id: evil.id, title: "<b>", kind: "quiz", input: evil.input! },
  ]);
  assert.doesNotMatch(page, /<script>alert|<img|<b>/u);
  assert.match(page, /if \(a &lt; b\)/u);
});

const AI = {
  writer: "stand-in",
  judge: "stand-in",
  rubric: "r1",
  commit: "abc",
  date: "2026-12-26",
};

await test("the report puts the ways side by side and says what each part adds", () => {
  const text = benchmarkReport(entries, AI, {
    "event-loop/quiz/A/sample": 1,
    "event-loop/quiz/D/sample": 4,
  });
  assert.match(text, /\| Score \| A \| B \| C \| D \|/u);
  // Two lectures worth a draft stand behind each mean.
  assert.match(text, /\| Said in the lecture \| 0% \(2\) .*\| 100% \(2\) \|/u);
  assert.match(
    text,
    /\| Names the right moment \| - \| - \| 0% \(2\) \| 100% \(2\) \|/u,
  );
  assert.match(
    text,
    /\| Adarsh's mark.*\| 1\.0 \(1\) \| - \| - \| 4\.0 \(1\) \|/u,
  );
  assert.match(text, /\| Right to write it or leave it out \| 67% \(3\)/u);
  assert.match(text, /The transcript \(C over B\) \| \+\d+ \| 2 of 2/u);
  assert.match(text, /All of it together \(D over A\) \| \+\d+ \| 2 of 2/u);
  assert.match(text, /\$0\.10/u);
  assert.match(text, /few lectures/iu);
  assert.match(text, /Who made Node\.js\?/u);
  assert.doesNotMatch(text, /NaN|undefined|null/u);
  // Without a draft in B there is nothing to compare it with.
  const without = entries.map((one) =>
    one.way === "B" ? { ...one, input: null, scores: { choice: 0 } } : one,
  );
  assert.doesNotMatch(benchmarkReport(without, AI), /B over A|C over B|-100/u);
});

const standIn = fileURLToPath(
  new URL("./setup/stand-in-claude.ts", import.meta.url),
);
const command = async (env: Record<string, string>, ...args: string[]) =>
  await new Promise<{ code: unknown; out: string }>((end) =>
    execFile(
      process.execPath,
      [
        fileURLToPath(new URL("../ai-apps/benchmark/cli.ts", import.meta.url)),
        ...args,
      ],
      // None of what this test has set: as from a person's own shell.
      { env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } },
      (error, out, complaint) =>
        end({ code: error?.code ?? 0, out: out + complaint }),
    ),
  );

await test("the command starts nothing without --yes, and makes a report again for free", async () => {
  const plan = await command(
    {},
    "--only",
    "event-loop,welcome",
    "--max-usd",
    "0.5",
  );
  assert.equal(plan.code, 0, plan.out);
  // 2 lectures × 4 ways × $0.50, and a judge for 4 drafts, twice at most.
  assert.match(plan.out, /8 drafts/u);
  assert.match(plan.out, /at most \$8\.00/u);
  assert.match(plan.out, /Nothing was started/u);
  assert.match(
    (await command({}, "--only", "nope")).out,
    /There is no lecture nope/u,
  );
  assert.match((await command({}, "--ways", "E")).out, /There is no way E/u);

  const folder = mkdtempSync(path.join(tmpdir(), "bench-"));
  try {
    const none = await command({}, "--report", "--out", folder);
    assert.equal(none.code, 1);
    assert.match(none.out, /no results/u);
    writeFileSync(
      path.join(folder, "results.json"),
      JSON.stringify({ about: AI, entries }),
    );
    assert.equal((await command({}, "--report", "--out", folder)).code, 0);
    const read = (name: string) =>
      readFileSync(path.join(folder, name), "utf8");
    const page = read("rate-these.html");
    const [paper] = JSON.parse(read("key.json")) as { code: string }[];
    writeFileSync(path.join(folder, "marks.txt"), `${paper!.code} 3`);
    const rated = await command({}, "--report", "--out", folder);
    assert.equal(rated.code, 0, rated.out);
    // His marks belong to this page: it is not drawn again.
    assert.equal(read("rate-these.html"), page);
    assert.match(read("report.md"), /3\.0 \(1\)/u);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

await test("the command with --yes gives the lecture to the program and keeps what came of it", async () => {
  // A database of its own: the command builds it anew.
  const own = new URL(process.env.DATABASE_URL!);
  own.pathname = own.pathname.replace(/_test$/u, "_cli_test");
  const folder = mkdtempSync(path.join(tmpdir(), "bench-"));
  try {
    const run = await command(
      { FLOW_TEST_DATABASE_URL: own.href },
      ...["--yes", "--only", "timers", "--ways", "D", "--out", folder],
      ...["--claude", standIn],
    );
    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /timers\/quiz\/D\/sample: no draft/u);
    const { entries: kept } = JSON.parse(
      readFileSync(path.join(folder, "results.json"), "utf8"),
    ) as { entries: Entry[] };
    assert.equal(kept[0]!.run.error, null);
    assert.equal(kept[0]!.run.costUsd, 0.25);
    assert.equal(kept[0]!.scores!.choice, 0);
    // Started again it has nothing left to do, and nothing to pay.
    const again = await command(
      {},
      ...["--only", "timers", "--ways", "D", "--out", folder],
    );
    assert.match(again.out, /^0 drafts/u);
  } finally {
    rmSync(folder, { recursive: true });
    await sql`drop database if exists ${sql.id(own.pathname.slice(1))}`.execute(
      flow.database,
    );
  }
});

await test("the judge has no tools and is not told of our server", async () => {
  const run = await claudeCode({
    model: "opus",
    maxUsd: 1,
    program: standIn,
  })({
    ask: "Judge this.",
    signal: AbortSignal.timeout(20_000),
  });
  assert.equal(run.error, null);
  const { args } = JSON.parse(run.reply) as { args: string[] };
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.ok(!args.includes("--mcp-config") && !args.includes("--allowedTools"));
  assert.ok(args.includes("--strict-mcp-config"));
});

await mcp.close();
await flow.close();
