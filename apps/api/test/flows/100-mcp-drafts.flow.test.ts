/**
 * An AI app writes a quiz, notes and a lab from the lecture's own words:
 * each names its moment in the video, is saved as a draft no learner sees,
 * and never loses what the person wrote.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import { startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { startMcp } from "./setup/flow-mcp.ts";

const flow = await startFlowApp();
const { admin, connected, close } = await startMcp(flow);
const teacher = await connected("draftteacher", "instructor");

const course = await createCourse(flow, {
  title: "Timers course",
  lessons: [{ title: "Timers" }, { title: "No words yet" }],
});
await flow.database
  .updateTable("courses")
  .set({ creator_id: teacher.userId })
  .where("id", "=", course.id)
  .execute();
clearAllCaches();
const other = await createCourse(flow, { title: "Somebody else's" });
const [lesson, silent] = course.lessons;
const at = { courseId: course.id, lessonId: lesson!.id };

/** Two hours of speech, a line every 30 seconds. */
const time = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(11, 23);
const vtt = `WEBVTT\n\n${Array.from(
  { length: 240 },
  (_, index) =>
    `${time(index * 30)} --> ${time(index * 30 + 30)}\nPoint ${index}: a timer waits at least as long as you ask.`,
).join("\n\n")}`;
const mediaId = crypto.randomUUID();
await flow.database
  .insertInto("media_assets")
  .values({
    id: mediaId,
    owner_id: teacher.userId,
    type: "video",
    storage_provider: "s3",
    storage_key: `flow/${mediaId}.mp4`,
    original_filename: "timers.mp4",
    mime_type: "video/mp4",
    size_bytes: 1000,
    metadata: {},
    status: "ready",
  })
  .execute();
await flow.database
  .updateTable("course_lessons")
  .set({ content_media_id: mediaId })
  .where("id", "=", lesson!.id)
  .execute();
await flow.database
  .insertInto("lesson_subtitles")
  .values({
    id: crypto.randomUUID(),
    lesson_id: lesson!.id,
    media_asset_id: mediaId,
    language: "en",
    label: "English",
    storage_key: `flow/${mediaId}.vtt`,
    kind: "captions",
    source: "youtube",
    created_at: new Date(),
    updated_at: new Date(),
  })
  .execute();
flow.storage.put(`flow/${mediaId}.vtt`, Buffer.from(vtt), "text/vtt");
clearAllCaches();

const source = { from: "1:59:00", to: "1:59:50" };
interface Saved {
  saved: boolean;
  check: { ok: boolean; errors: { message: string }[] };
  labId?: string;
  quizId?: string;
}
const save = async (action: string, input: Record<string, unknown>) =>
  (await teacher.act("save_draft", action, input)) as unknown as Saved;
const kept = async (kind: string) =>
  await flow.database
    .selectFrom("veo_ai_drafts")
    .selectAll()
    .where("lesson_id", "=", lesson!.id)
    .where("kind", "=", kind as "quiz")
    .orderBy("created_at")
    .execute();

await test("the app reads the whole lecture, to its last minute, part after part", async () => {
  let text = "";
  for (let from = 0, more = true; more;) {
    const part = await teacher.call("get_lecture_material", { ...at, from });
    assert.equal(part.isError, false, part.text);
    text += part.text;
    const next = /\[cut: call again with "from": (\d+)\]$/u.exec(part.text);
    more = next !== null;
    if (more) from = Number(next![1]);
  }
  assert.match(text, /\[1:59:00\]/u);
  assert.match(text, /Point 239/u);
});

await test("a quiz question about the last minute is saved with its moment", async () => {
  const question = {
    questionType: "single_choice",
    prompt: "How long does a timer wait?",
    points: 1,
    options: [
      { text: "At least as long as asked", isCorrect: true },
      { text: "Exactly as long as asked", isCorrect: false },
    ],
  };
  const bare = await save("quiz", { ...at, questions: [question] });
  assert.equal(bare.saved, false);
  assert.match(bare.check.errors[0]!.message, /which part of the video/u);
  const late = { from: "2:10:00", to: "2:11:00" };
  assert.equal(
    (await save("quiz", { ...at, questions: [{ ...question, source: late }] }))
      .saved,
    false,
  );
  const good = await save("quiz", {
    ...at,
    questions: [{ ...question, source }],
  });
  assert.equal(good.saved, true, JSON.stringify(good));
  const [row] = await kept("quiz");
  assert.equal(row!.item_id, good.quizId);
  assert.deepEqual(row!.sources, [
    { item: question.prompt, from: 7140, to: 7190 },
  ]);
  assert.ok(row!.connection_id);
});

await test("a lecture without a transcript is written only on the person's word", async () => {
  const input = {
    courseId: course.id,
    lessonId: silent!.id,
    doc: { schemaVersion: 1, blocks: [] },
    sections: [],
  };
  const refused = await teacher.act("check_draft", "note", input);
  assert.match(JSON.stringify(refused), /no transcript yet/u);
});

const note = (text: string) => ({
  schemaVersion: 1,
  blocks: [{ type: "paragraph", content: [{ type: "text", text, marks: [] }] }],
});

await test("notes are saved as a draft; what the person wrote before is kept", async () => {
  const path = `/v1/courses/${course.id}/lessons/${lesson!.id}/notes`;
  const mine = await admin.put(`${path}/draft`, { doc: note("My own words") });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.equal((await admin.post(`${path}/publish`)).status, 200);

  const saved = await save("note", {
    ...at,
    doc: note("The AI's words"),
    sections: [{ heading: "The note", source }],
  });
  assert.equal(saved.saved, true, JSON.stringify(saved));
  const draft = await admin.get(`${path}/draft`);
  assert.match(JSON.stringify(draft.body), /The AI's words/u);
  const learners = await admin.get(path);
  assert.match(JSON.stringify(learners.body), /My own words/u);
  const [row] = await kept("note");
  assert.deepEqual(row!.previous, note("My own words"));

  for (let round = 0; round < 6; round += 1)
    await save("note", {
      ...at,
      doc: note(`Round ${round}`),
      sections: [{ heading: "The note", source }],
    });
  const copies = (await kept("note")).filter((one) => one.previous !== null);
  assert.equal(copies.length, 7, "no replaced copy is thrown away");
});

const answerCode = "module.exports = (ms) => ms >= 1;";
const lab = {
  ...at,
  title: "Is it a timer?",
  kind: "node",
  difficulty: "easy",
  estimatedMinutes: 10,
  topics: ["Timers"],
  statement: "Say whether the wait is one millisecond or more.",
  starterFiles: [
    { path: "index.js", content: "module.exports = (ms) => {\n  // TODO\n};" },
  ],
  solutionFiles: [{ path: "index.js", content: answerCode }],
  entry: { file: "index.js" },
  tests: {
    format: "script",
    source:
      'test("one", () => { expect(require("./index")(1)).toBe(true); });\ntest("none", () => { expect(require("./index")(0)).toBe(false); });\ntest.hidden("more", () => { expect(require("./index")(9)).toBe(true); });',
    tests: [],
  },
  hints: [{ id: "h1", body: "Compare with 1." }],
  editorial: "A timer waits at least 1 ms.",
  steps: [{ name: "The shortest wait", source }],
};

await test("a lab is saved as a draft whose tests were not run; the next save changes it", async () => {
  const made = await save("lab", lab);
  assert.equal(made.saved, true, JSON.stringify(made));
  assert.match(JSON.stringify(made), /not run yet/u);
  const read = async () =>
    (
      await admin.get<{
        title: string;
        status: string;
        createdWithAi: boolean;
        editable: { statement: string };
      }>(`/v1/coding-exercises/${made.labId}`)
    ).body.data!;
  assert.equal((await read()).status, "draft");
  assert.equal((await read()).createdWithAi, true);

  const again = await save("lab", {
    ...lab,
    labId: made.labId,
    statement: "Say it better.",
  });
  assert.equal(again.labId, made.labId);
  assert.match(
    JSON.stringify((await kept("lab")).at(-1)!.previous),
    /Say whether the wait/u,
  );
  // Sent twice by an app that did not hear the answer: no second lab.
  const twice = await teacher.call("save_draft", {
    action: "lab",
    input: lab,
  });
  assert.equal(twice.isError, true);
  assert.match(twice.text, new RegExp(made.labId as string, "u"));
  assert.equal((await read()).editable.statement, "Say it better.");

  // Once published, its title is what learners see: a draft save leaves it.
  await flow.database
    .updateTable("coding_exercises")
    .set({ status: "published" })
    .where("id", "=", made.labId!)
    .execute();
  await save("lab", { ...lab, labId: made.labId, title: "Another title" });
  assert.equal((await read()).title, lab.title);
});

await test("a draft goes only to one's own course, and a lab only to its own lesson", async () => {
  const foreign = { courseId: other.id, lessonId: other.lessons[0]!.id };
  for (const [action, input] of [
    ["lab", { ...lab, ...foreign }],
    [
      "note",
      {
        ...foreign,
        doc: note("x"),
        sections: [{ heading: "The note", source }],
      },
    ],
  ] as const) {
    const answer = await teacher.call("save_draft", { action, input });
    assert.equal(answer.isError, true, action);
  }
  const own = await save("lab", { ...lab, title: "Another lab" });
  const moved = await teacher.call("save_draft", {
    action: "lab",
    input: {
      ...lab,
      labId: own.labId,
      lessonId: silent!.id,
      withoutTranscript: true,
      steps: [{ name: "The shortest wait" }],
    },
  });
  assert.match(moved.text, /LAB_NOT_FOUND/u);
  const strange = await admin.post<{ id: string }>(
    `/v1/courses/${other.id}/coding-exercises`,
    { lessonId: foreign.lessonId, title: "Theirs", kind: "node" },
  );
  assert.equal(strange.status, 201, JSON.stringify(strange.body));
  const taken = await teacher.call("save_draft", {
    action: "lab",
    input: { ...lab, labId: strange.body.data!.id },
  });
  assert.equal(taken.isError, true);
  assert.match(taken.text, /FORBIDDEN/u);
});

await test("the rules are there for each kind of draft", async () => {
  for (const kind of ["quiz", "note", "lab"]) {
    const rules = await teacher.call("get_house_standard", { kind });
    assert.equal(rules.isError, false, rules.text);
    assert.match(rules.text, /part of the video/u, kind);
  }
});

await close();
await flow.close();
