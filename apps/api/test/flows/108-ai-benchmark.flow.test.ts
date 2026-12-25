/**
 * The quality benchmark (test/ai-apps/benchmark), proven without any real
 * AI: a stand-in writes and another one judges. A real run costs money and
 * is started by hand.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { startFlowApp } from "./setup/flow-app.ts";
import { startMcp } from "./setup/flow-mcp.ts";
import {
  readCases,
  sampleCases,
  seedCases,
} from "../ai-apps/benchmark/cases.ts";
import { requestFor, shapeFor, type Way } from "../ai-apps/benchmark/ways.ts";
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

await mcp.close();
await flow.close();
