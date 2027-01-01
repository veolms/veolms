/**
 * An AI app looks after quizzes, labs, AI runs and certificates: what no
 * learner sees changes at once; the rest waits for the person's click, and
 * a lab is published only with a run of its tests in the person's browser.
 */
import "./setup/mcp-env.ts";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import { startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { startMcp } from "./setup/flow-mcp.ts";
import { takeABreak } from "./setup/flow-tool-calls.ts";

const flow = await startFlowApp();
const { admin, connected, close } = await startMcp(flow);
const boss = await connected("teachboss", "admin");
const labber = await connected("teachlabber", "admin");
const teacher = await connected("teachteacher", "instructor");
type Who = typeof boss;
type Input = Record<string, unknown>;

const course = await createCourse(flow, {
  title: "Teaching course",
  lessons: [{ title: "Timers" }, { title: "Streams" }],
});
clearAllCaches();
const [lesson, second] = course.lessons;

const change = (who: Who, action: string, input: Input) =>
  who.act("teaching_change", action, input);
const read = async (who: Who, action: string, input: Input = {}) =>
  (await who.act("teaching_read", action, input)).data as Input;
const now = async (who: Who, action: string, input: Input) => {
  const answer = await change(who, action, input);
  assert.equal(answer.done, true, `${action}: ${JSON.stringify(answer)}`);
  return answer.id as string;
};
const asks = async (who: Who, action: string, input: Input) => {
  const answer = await change(who, action, input);
  assert.equal(
    answer.status,
    "waiting_for_confirm",
    `${action}: ${JSON.stringify(answer)}`,
  );
  return answer.confirmId as string;
};
interface Clicked {
  state: string;
  error: string | null;
}
const click = async (who: Who, id: string, body: Input = {}) =>
  await who.browser.post<Clicked>(`/v1/ai-actions/${id}/confirm`, body);
const code = (who: Who) => ({
  proof: { kind: "code", code: who.backupCodes.shift()! },
});
const confirmed = async (
  who: Who,
  action: string,
  input: Input,
  body: Input = {},
) => {
  const id = await asks(who, action, input);
  const done = await click(who, id, body);
  assert.equal(
    done.body.data?.state,
    "done",
    `${action}: ${JSON.stringify(done.body)}`,
  );
  return id;
};
const refused = async (who: Who, action: string, input: Input) => {
  await takeABreak(flow, who.userId);
  const answer = await who.call("teaching_change", { action, input });
  assert.equal(answer.isError, true, `${action}: ${answer.text}`);
  return answer.text;
};
const codeOf = (answer: { body: unknown }) =>
  (answer.body as { error?: { code?: string } }).error?.code;

interface Quiz {
  id: string;
  title: string;
  status: string;
  versions: { id: string; versionNumber: number }[];
  editableVersion: { questions: { id: string; prompt: string }[] };
  assignments: {
    id: string;
    lessonId: string;
    passPercentage: number;
    quizVersionId: string;
  }[];
}
const quizNow = async (id: string) =>
  (await admin.get<Quiz>(`/v1/quizzes/${id}`)).body.data!;
const question = (prompt: string) => ({
  questionType: "single_choice",
  prompt,
  points: 1,
  options: [
    { text: "Yes", isCorrect: true },
    { text: "No", isCorrect: false },
  ],
});

let quizId: string;

await test("a quiz is written at once, and reaches learners only by clicks", async () => {
  quizId = await now(boss, "create_quiz", { title: "Timers quiz" });
  await now(boss, "add_question", { quizId, ...question("Do timers wait?") });
  await now(boss, "add_question", { quizId, ...question("Extra?") });
  const extra = (await quizNow(quizId)).editableVersion.questions[1]!;
  await now(boss, "edit_question", {
    quizId,
    questionId: extra.id,
    prompt: "Extra one?",
  });
  const gone = await confirmed(boss, "delete_question", {
    quizId,
    questionId: extra.id,
  });
  assert.equal((await quizNow(quizId)).editableVersion.questions.length, 1);
  await boss.browser.post(`/v1/ai-actions/${gone}/undo`);
  assert.equal((await quizNow(quizId)).editableVersion.questions.length, 2);
  await now(boss, "edit_quiz", { quizId, title: "Timers check" });

  // Rewritten after the ask: the click does not publish what nobody saw.
  const stale = await asks(boss, "publish_quiz", { quizId, show: false });
  await now(boss, "edit_question", {
    quizId,
    questionId: (await quizNow(quizId)).editableVersion.questions[0]!.id,
    prompt: "Do timers wait at least that long?",
  });
  assert.equal(codeOf(await click(boss, stale)), "CONFIRM_CHANGED");

  await confirmed(boss, "publish_quiz", { quizId, show: false });
  await now(boss, "place_hidden_quiz", {
    quizId,
    courseId: course.id,
    lessonId: lesson!.id,
    passPercentage: 60,
  });
  const [placed] = (await quizNow(quizId)).assignments;
  await now(boss, "quiz_settings", {
    quizId,
    assignmentId: placed!.id,
    passPercentage: 50,
  });
  // The page holds the questions, and a rule changed after the ask counts.
  const show = await asks(boss, "show_hide_quiz", { quizId, show: true });
  const page = JSON.stringify(
    (await boss.browser.get(`/v1/ai-actions/${show}`)).body,
  );
  assert.match(page, /wait at least that long/u);
  assert.match(page, /passPercentage/u);
  const rules = { quizId, assignmentId: placed!.id };
  await now(boss, "quiz_settings", { ...rules, passPercentage: 100 });
  assert.equal(codeOf(await click(boss, show)), "CONFIRM_CHANGED");
  await now(boss, "quiz_settings", { ...rules, passPercentage: 50 });
  await confirmed(boss, "show_hide_quiz", { quizId, show: true });
  assert.equal((await quizNow(quizId)).status, "published");
});

await test("a corrected quiz is not shown with its old questions, and questions sent at once all arrive", async () => {
  const id = await now(boss, "create_quiz", { title: "Corrected" });
  await now(boss, "add_question", { quizId: id, ...question("Wrong?") });
  await confirmed(boss, "publish_quiz", { quizId: id, show: false });
  await takeABreak(flow, boss.userId);
  const sent = await Promise.all(
    ["One?", "Two?", "Three?"].map((prompt) =>
      boss.call("teaching_change", {
        action: "add_question",
        input: { quizId: id, ...question(prompt) },
      }),
    ),
  );
  assert.ok(
    sent.every((answer) => !answer.isError),
    JSON.stringify(sent),
  );
  assert.equal((await quizNow(id)).editableVersion.questions.length, 4);
  assert.match(
    await refused(boss, "show_hide_quiz", { quizId: id, show: true }),
    /publish_quiz/u,
  );
});

await test("once learners see the quiz, its title, rules and version wait too", async () => {
  const [placed] = (await quizNow(quizId)).assignments;
  await asks(boss, "edit_quiz", { quizId, title: "Another" });
  const id = await asks(boss, "quiz_settings", {
    quizId,
    assignmentId: placed!.id,
    passPercentage: 90,
  });
  const shown = await boss.browser.get<{ changes: unknown[] }>(
    `/v1/ai-actions/${id}`,
  );
  assert.deepEqual(shown.body.data!.changes, [
    { field: "passPercentage", before: 50, after: 90 },
  ]);

  await now(boss, "add_question", { quizId, ...question("New?") });
  await confirmed(boss, "publish_quiz", { quizId, show: true });
  await confirmed(boss, "swap_quiz_version", {
    quizId,
    assignmentId: placed!.id,
    versionNumber: 2,
  });
  const after = await quizNow(quizId);
  assert.equal(after.assignments[0]!.quizVersionId, after.versions[1]!.id);
  assert.equal(after.title, "Timers check");
  assert.match(
    await refused(boss, "place_hidden_quiz", {
      quizId,
      courseId: course.id,
      lessonId: second!.id,
    }),
    /place_quiz/u,
  );
});

await test("a deleted quiz comes back with an undo; taking it off a lesson asks for a code", async () => {
  const gone = await confirmed(boss, "delete_quiz", { quizId });
  assert.equal((await admin.get(`/v1/quizzes/${quizId}`)).status, 404);
  const undone = await boss.browser.post(`/v1/ai-actions/${gone}/undo`);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  const [placed] = (await quizNow(quizId)).assignments;
  assert.ok(placed, "it is on its lesson again");

  const off = await asks(boss, "remove_quiz_from_lesson", {
    quizId,
    assignmentId: placed.id,
  });
  assert.equal(codeOf(await click(boss, off)), "PROOF_NEEDED");
  assert.equal((await click(boss, off, code(boss))).body.data!.state, "done");
  const place = await asks(boss, "place_quiz", {
    quizId,
    courseId: course.id,
    lessonId: second!.id,
    availableFrom: "2027-01-01T00:00:00.000Z",
  });
  const page = await boss.browser.get(`/v1/ai-actions/${place}`);
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.match(JSON.stringify(page.body), /2027-01-01.*wait at least/su);
  assert.match(JSON.stringify(page.body), /maxAttempts/u);
  assert.equal((await click(boss, place)).body.data!.state, "done");
  assert.match(
    await refused(boss, "place_quiz", {
      quizId,
      courseId: course.id,
      lessonId: second!.id,
    }),
    /already has a quiz/iu,
  );
  await confirmed(
    boss,
    "set_quiz_pass_price",
    { courseId: course.id, pricingType: "paid", price: 200 },
    code(boss),
  );
});

interface Lab {
  title: string;
  status: string;
  editable: { suiteHash: string; statement: string };
  assignments: { id: string; noteOnly: boolean }[];
}
const labNow = async (id: string) =>
  (await admin.get<Lab>(`/v1/coding-exercises/${id}`)).body.data!;

await test("a lab is published only with a run of its tests from the person's browser", async () => {
  const labId = await now(labber, "create_lab", {
    courseId: course.id,
    lessonId: lesson!.id,
    title: "Is it a timer?",
    kind: "node",
  });
  await now(labber, "edit_lab", {
    labId,
    statement: "Say whether the wait is one millisecond or more.",
    entry: { file: "index.js" },
    starterFiles: [{ path: "index.js", content: "// TODO" }],
    solutionFiles: [
      { path: "index.js", content: "module.exports = (ms) => ms >= 1;" },
    ],
    tests: {
      format: "script",
      source:
        'test("one", () => { expect(require("./index")(1)).toBe(true); });',
      tests: [],
    },
  });
  const [placed] = (await labNow(labId)).assignments;
  await now(labber, "lab_placement", {
    labId,
    assignmentId: placed!.id,
    noteOnly: true,
  });
  await now(labber, "lab_placement", {
    labId,
    assignmentId: placed!.id,
    noteOnly: false,
  });

  const early = await asks(labber, "publish_lab", { labId });
  await now(labber, "edit_lab", { labId, solutionPolicy: "always" });
  assert.equal(codeOf(await click(labber, early)), "CONFIRM_CHANGED");
  const id = await asks(labber, "publish_lab", { labId });
  const page = await labber.browser.get<{ runsLab: string | null }>(
    `/v1/ai-actions/${id}`,
  );
  assert.equal(page.body.data!.runsLab, labId);
  const labRun = {
    suiteHash: (await labNow(labId)).editable.suiteHash,
    solutionPassed: true,
    starterFailed: true,
    scriptTests: [{ id: "one", name: "one", hidden: false }],
  };
  assert.equal(codeOf(await click(labber, id)), "LAB_RUN_NEEDED");
  assert.equal(
    codeOf(
      await click(labber, id, { labRun: { ...labRun, solutionPassed: false } }),
    ),
    "LAB_ANSWER_FAILS",
  );
  const done = await click(labber, id, { labRun });
  assert.equal(done.body.data!.state, "done", JSON.stringify(done.body));
  assert.equal((await labNow(labId)).status, "published");

  await asks(labber, "edit_lab", { labId, title: "Seen by learners" });
  await now(labber, "edit_lab", { labId, statement: "The next version." });
  const old = await asks(labber, "publish_lab", { labId });
  await now(labber, "edit_lab", { labId, statement: "Yet another." });
  assert.equal(codeOf(await click(labber, old, { labRun })), "CONFIRM_CHANGED");

  const gone = await confirmed(labber, "delete_lab", { labId });
  assert.equal((await admin.get(`/v1/coding-exercises/${labId}`)).status, 404);
  await labber.browser.post(`/v1/ai-actions/${gone}/undo`);
  assert.equal((await labNow(labId)).status, "published");
});

await test("a teacher's app cannot read or change another teacher's quiz or lab", async () => {
  for (const [door, action] of [
    ["teaching_read", "open_quiz"],
    ["teaching_change", "delete_quiz"],
  ] as const) {
    await takeABreak(flow, teacher.userId);
    const answer = await teacher.call(door, { action, input: { quizId } });
    assert.equal(answer.isError, true, action);
    assert.doesNotMatch(answer.text, /Timers check/u);
  }
});

await test("certificates are counted, without codes or printed names", async () => {
  await flow.database
    .insertInto("certificates")
    .values({
      id: crypto.randomUUID(),
      public_code: "7P5S1588Z9M04ASG",
      user_id: boss.userId,
      course_id: course.id,
      recipient_name: "Printed Person",
      course_title: "Teaching course",
      course_slug: course.slug,
      academy_name: "Academy",
      site_origin: "http://localhost",
      template_key: "builtin",
      template_version: 1,
      issued_on: "2026-12-25",
      issued_at: new Date(),
      issued_by: null,
      rule_snapshot: JSON.stringify({}),
      revoked_at: null,
      revoked_by: null,
      revoke_reason: null,
      design_id: null,
    })
    .execute();
  const answer = await read(boss, "certificates", { courseId: course.id });
  const text = JSON.stringify(answer);
  assert.equal((answer.items as unknown[]).length, 1);
  assert.doesNotMatch(text, /7P5S|Printed Person|verify/u);
  await confirmed(boss, "certificate_threshold", {
    courseId: course.id,
    thresholdPercent: 80,
  });
  assert.equal(
    (await read(boss, "certificates", { courseId: course.id }))
      .thresholdPercent,
    80,
  );
  await confirmed(boss, "set_certificate_settings", { thresholdPercent: 90 });
  const settings = await read(boss, "certificate_settings");
  assert.equal(settings.thresholdPercent, 90);
});

await test("an AI run without a key is refused at the ask, and the lists can be read", async () => {
  assert.match(
    await refused(boss, "ai_run_start", { courseId: course.id }),
    /AI_RUN_BLOCKED/u,
  );
  for (const action of [
    "my_quizzes",
    "ai_available",
    "certificate_designs",
  ] as const)
    await read(boss, action);
  for (const action of [
    "quiz_placements",
    "quiz_pass_price",
    "labs",
    "ai_run_estimate",
    "ai_run_latest",
  ] as const)
    await read(boss, action, { courseId: course.id });
  await read(boss, "open_quiz", { quizId });
});

await close();
await flow.close();
