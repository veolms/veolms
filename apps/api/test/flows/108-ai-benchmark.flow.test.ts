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
import { takeABreak } from "./setup/flow-tool-calls.ts";
import { lab, question, type Input } from "./setup/benchmark-drafts.ts";
import { done, judge, writer } from "./setup/benchmark-stand-ins.ts";
import type { AiApp } from "../ai-apps/check.ts";
import {
  ratingPage,
  readMarks,
  samplePapers,
  type Sample,
} from "../ai-apps/benchmark/blind.ts";
import { benchmarkReport } from "../ai-apps/benchmark/report.ts";
import {
  plannedRuns,
  runBenchmark,
  isDone,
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
  // Its guide begins with whoami.
  assert.equal(d.tools.length, 6);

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

await test("two transcripts of a lecture make two courses, in the order of the lectures", async () => {
  const [one, two] = [cases[2]!, cases[0]!];
  const twice = [one, two].map((lecture, index) => ({
    ...lecture,
    id: `twice-${index}`,
    transcripts: {
      elevenlabs: lecture.transcripts.sample!,
      whisper: lecture.transcripts.sample!,
    },
  }));
  const where = await seedCases(flow, teacher.userId, twice);
  const [left, right] = ["elevenlabs", "whisper"].map((source) =>
    where("twice-0", source),
  );
  assert.notEqual(left!.courseId, right!.courseId);
  await takeABreak(flow, teacher.userId);
  const { text } = await teacher.call("get_lecture_material", { ...right! });
  assert.match(text, /number 1 of 2/u);
  assert.match(text, /NOT taught yet[^#]*Welcome to the course/u);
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
      JSON.stringify({
        ...{ course: "Node", position: 2 },
        ...{ title: "Timers", notes: "n", worthADraft: true },
      }),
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
    // In the order of the course, not of the names.
    const first = {
      course: "Node",
      position: 1,
      title: "Why",
      worthADraft: true,
    };
    put("why/lecture.json", JSON.stringify(first));
    put("why/whisper.vtt", vtt);
    assert.deepEqual(
      readCases(folder).map((lecture) => lecture.id),
      ["why", "timers"],
    );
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

const loopOnly = {
  ...setup,
  cases: few.filter((one) => one.id === "event-loop"),
  kinds: ["quiz"] as Kind[],
};

await test("a failure is kept, tried again on the next start, and two in a row stop the run", async () => {
  const kept = new Map<string, Entry>();
  const keep = async (one: Entry) =>
    void kept.set(one.way, structuredClone(one));
  let asked = 0;
  await runBenchmark({
    ...loopOnly,
    writer: async (job) => {
      asked += 1;
      if (asked === 1) return await writer(job);
      throw new Error("Usage limit reached.");
    },
    judge,
    onDone: keep,
  });
  // A is done; B and C failed, and D was not even tried.
  assert.deepEqual([...kept.keys()], ["A", "B", "C"]);
  assert.equal(asked, 3);
  assert.deepEqual(
    [kept.get("B")!.run.error, kept.get("B")!.scores],
    ["Usage limit reached.", null],
  );
  assert.deepEqual(
    plannedRuns(loopOnly.cases, ["quiz"], setup.ways)
      .filter((one) => !isDone([...kept.values()], one.id))
      .map((one) => one.way),
    ["B", "C", "D"],
  );

  // Now the judge fails: its drafts are kept, and only judged again later.
  asked = 0;
  await runBenchmark({
    ...loopOnly,
    writer: async (job) => {
      asked += 1;
      return await writer(job);
    },
    judge: async () => done("Hm.", 0.3),
    have: [...kept.values()],
    onDone: keep,
  });
  assert.equal(asked, 2);
  assert.match(kept.get("C")!.judgeError!, /no JSON/u);
  assert.equal(kept.get("C")!.scores!.passes, 1);
  assert.equal(kept.get("C")!.scores!.right, null);
  assert.equal(kept.get("C")!.judgeCostUsd, 0.6);
  await runBenchmark({
    ...loopOnly,
    ways: ["C"],
    writer: async () => {
      throw new Error("It must not write again.");
    },
    judge,
    have: [...kept.values()],
    onDone: keep,
  });
  assert.equal(kept.get("C")!.scores!.said, 1);
  assert.equal(kept.get("C")!.judgeError, null);
  assert.ok(Math.abs(kept.get("C")!.judgeCostUsd - 0.9) < 1e-9);
});

await test("a paid draft is kept before it is judged", async () => {
  const seen: string[] = [];
  await runBenchmark({
    ...loopOnly,
    ways: ["D"],
    writer,
    judge: async (job) => {
      seen.push("judging");
      return await judge(job);
    },
    onDone: async (one) =>
      // Killed while it is judged, it is judged on the next start.
      void seen.push(isDone([one], one.id) ? "done" : "kept"),
  });
  assert.deepEqual(seen, ["kept", "judging", "done"]);
});

/** Saves these one after another, with what is not ours to read as well. */
const saves =
  (kind: Kind, ...inputs: Input[]): AiApp =>
  async ({ url, key }) => {
    const client = new Client({ name: "saves", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(url!), {
        requestInit: { headers: { authorization: `Bearer ${key}` } },
      }),
    );
    for (const input of inputs)
      await client.callTool({
        name: "save_draft",
        arguments: { action: kind, input: { ...at, ...input } },
      });
    await client.close();
    return done("Done.", 0.1);
  };

await test("a quiz saved in parts is one quiz, and one that never passes is still scored", async () => {
  const about = (prompt: string, times?: string[]) => ({
    title: "",
    questions: [question(prompt, ["4173", "3000"], times)],
  });
  const [parts] = await runBenchmark({
    ...loopOnly,
    ways: ["C"],
    writer: saves(
      "quiz",
      about("On which port does Teapot listen?"),
      about("What number stands behind localhost for Teapot?"),
      about("On which port does Teapot listen?"),
    ),
    judge,
  });
  const { questions } = parts!.input as { questions: { prompt: string }[] };
  assert.equal(questions.length, 2);
  assert.equal(parts!.scores!.choice, 1);

  const [refused] = await runBenchmark({
    ...loopOnly,
    ways: ["D"],
    writer: saves("quiz", {
      questions: [
        {
          ...question("Is it 4173?", ["Yes", "No"], ["8:15", "8:40"]),
          options: [
            { text: "Yes", isCorrect: false },
            { text: "No", isCorrect: false },
          ],
        },
      ],
    }),
    judge,
  });
  assert.ok(refused!.input);
  assert.deepEqual([refused!.scores!.passes, refused!.scores!.choice], [0, 1]);

  const [made] = await runBenchmark({
    ...loopOnly,
    kinds: ["lab"],
    ways: ["C"],
    writer: saves("lab", { ...lab(), labId: null }),
    judge: async () => done("Hm.", 0),
  });
  assert.equal(made!.scores!.code, 1);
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
  const drawn = samplePapers(entries, 1);
  const { papers } = drawn;
  // One lecture for each kind, in all four ways.
  assert.equal(papers.length, 8);
  assert.equal(new Set(papers.map((one) => one.code)).size, 8);
  const page = ratingPage(drawn);
  for (const { code } of papers) assert.ok(page.includes(code));
  assert.match(page, /Who made Node\.js\?/u);
  assert.doesNotMatch(
    page,
    /transcript|\/sample|event-loop|streams\/|8:15|37:50|\bway\b|quiz\/[A-D]|judge/iu,
  );
  // Sorted by nothing that tells: another draw has another order.
  const orders = Array.from({ length: 12 }, () =>
    samplePapers(entries, 1)
      .papers.map((one) => one.id)
      .join(),
  );
  assert.ok(new Set(orders).size > 1);

  const [first, second] = papers;
  const { page: name } = drawn;
  const marks = readMarks(
    `Page ${name}\n${first!.code} 4 Good, 2 slips.\n${second!.code.toLowerCase()}: 1, no\n`,
    drawn,
  );
  assert.deepEqual(marks, { [first!.id]: 4, [second!.id]: 1 });
  const wrong = (text: string) => () =>
    readMarks(`Page ${name}\n${text}`, drawn);
  assert.throws(wrong("Z99 3"), /Z99/u);
  assert.throws(wrong(`${first!.code} 5`), /mark/u);
  assert.throws(wrong(`${first!.code} good`), /mark/u);
  assert.throws(wrong("nothing"), /no marks/u);
  // Another page may use the same codes for other drafts.
  assert.throws(
    () => readMarks(`Page XXXX\n${first!.code} 3`, drawn),
    /another page/u,
  );

  // Not every kind was written up in every way.
  const fewer = entries.filter(
    (one) => one.kind === "quiz" || one.way === "A" || one.way === "D",
  );
  assert.equal(samplePapers(fewer, 1).papers.length, 6);
  // By its title alone an AI often writes nothing: the others are still rated.
  const refused = entries.map((one) =>
    one.way === "A" ? { ...one, input: null } : one,
  );
  assert.equal(samplePapers(refused, 1).papers.length, 6);
  // Nothing to put side by side: no page.
  const alone = refused.filter((one) => one.way === "A" || one.way === "D");
  assert.equal(samplePapers(alone, 1).papers.length, 0);
});

await test("what a draft says cannot run in the rating page", () => {
  const evil = structuredClone(entry("event-loop", "quiz", "D"));
  const [one] = (evil.input as { questions: { prompt: string }[] }).questions;
  one!.prompt =
    "<script>alert(1)</script> `<img src=x>`\n```js\nif (a < b) {}\n```";
  const page = ratingPage({
    page: "ABCD",
    papers: [
      {
        ...{ code: "A2", id: evil.id, title: "<b>" },
        ...{ kind: "quiz", input: evil.input! },
      },
    ],
  });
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
  // Nor where the judge has not scored both, or the app failed.
  const unjudged = entries.map((one) =>
    one.way === "D"
      ? {
          ...one,
          scores: { ...one.scores, right: null, said: null },
          judgeError: "limit",
        }
      : one,
  );
  assert.doesNotMatch(benchmarkReport(unjudged, AI), /D over/u);
  const failed = entries.map((one) =>
    one.way === "D"
      ? {
          ...one,
          input: null,
          scores: null,
          run: { ...one.run, costUsd: null, error: "limit" },
        }
      : one,
  );
  const said = benchmarkReport(failed, AI);
  assert.match(said, /Price of a draft \|.*\| - \|/u);
  assert.match(said, /6 runs did not say their price/u);
  assert.match(text, /\| Questions or parts \| 1\.0 \(2\)/u);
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
  assert.match(plan.out, /at most about \$8\.00/u);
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
    const key = JSON.parse(read("key.json")) as Sample;
    const [paper] = key.papers;
    writeFileSync(
      path.join(folder, "marks.txt"),
      `Page ${key.page}\n${paper!.code} 3`,
    );
    const rated = await command({}, "--report", "--out", folder);
    assert.equal(rated.code, 0, rated.out);
    assert.match(rated.out, /have no mark/u);
    // His marks belong to this page: it is not drawn again.
    assert.equal(read("rate-these.html"), page);
    assert.match(read("report.md"), /3\.0 \(1\)/u);

    // Cut off in the middle: it says which file, and touches nothing.
    writeFileSync(path.join(folder, "results.json"), '{"about":');
    const broken = await command({}, "--report", "--out", folder);
    assert.equal(broken.code, 1);
    assert.match(broken.out, /results\.json cannot be read/u);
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
