import assert from "node:assert/strict";
import { test } from "node:test";
import type { CreateQuizQuestionRequest } from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { WRITING_STYLE } from "../recipes/writing-style.ts";
import { checkQuiz, checkQuizTool, saveQuizDraft } from "./quiz.tools.ts";
import { getHouseStandard } from "./house-standard.ts";
import type { ToolServices } from "./tool-services.ts";

const actor = { id: "11111111-1111-4111-8111-111111111111", roles: ["admin"] };
const COURSE = "22222222-2222-4222-8222-222222222222";
const LESSON = "33333333-3333-4333-8333-333333333333";
const LIVE = "What does setTimeout do?";
const via = { via: "app" as const };

const question = (
  prompt: string,
  rightCount = 1,
  type: CreateQuizQuestionRequest["questionType"] = "single_choice",
): CreateQuizQuestionRequest & {
  source?: { from: string; to: string };
} => ({
  source: { from: "0:10", to: "0:50" },
  questionType: type,
  prompt,
  points: 1,
  options: ["one", "two", "three"].map((text, index) => ({
    text,
    isCorrect: index < rightCount,
  })),
});

function fakes(
  over: { quizId?: string | null; denied?: string; lines?: unknown[] } = {},
) {
  const calls: string[] = [];
  const kept: unknown[] = [];
  const services = {
    transcript: async () => over.lines ?? [{ from: 0, to: 60, text: "Timers" }],
    keepDraft: async (_actor: unknown, draft: unknown) => {
      kept.push(draft);
      return "kept";
    },
    assertCanManage: async (
      _actor: unknown,
      _courseId: string,
      permission: string,
    ) => {
      if (permission === over.denied)
        throw new AppError(403, "FORBIDDEN", "Unauthorized course access.");
    },
    courseService: {
      findLessonById: async () => ({ id: LESSON }),
    },
    livePrompts: async () => [LIVE],
    lessonQuizId: async () => over.quizId ?? null,
    oneSaveAtATime: async (_lessonId: string, work: () => Promise<unknown>) =>
      await work(),
    quizAuthoring: {
      createQuizWithQuestions: async (
        _actor: unknown,
        payload: { title: string; questions: unknown[] },
      ) => {
        calls.push(`create:${payload.title}:${payload.questions.length}`);
        return { id: "new-quiz" };
      },
      publish: async (_actor: unknown, quizId: string, visibility: string) => {
        calls.push(`publish:${quizId}:${visibility}`);
        return {
          id: quizId,
          versions: [{ id: "v1", publishedAt: "2026-12-22T10:00:00Z" }],
        };
      },
      addQuestion: async (
        _actor: unknown,
        quizId: string,
        payload: { prompt: string },
      ) => {
        assert.ok(!("source" in payload), "learners' data has no source");
        calls.push(`add:${quizId}:${payload.prompt}`);
        return { id: quizId };
      },
    },
    quizAssignments: {
      assign: async (
        _actor: unknown,
        courseId: string,
        lessonId: string,
        payload: { quizVersionId: string },
      ) => {
        calls.push(`assign:${courseId}:${lessonId}:${payload.quizVersionId}`);
        return {};
      },
    },
  } as unknown as ToolServices;
  return { services, calls, kept };
}

await test("get_house_standard gives the quiz rules in plain words and the writing style", async () => {
  const output = await getHouseStandard.run(
    {} as ToolServices,
    actor,
    { kind: "quiz" },
    via,
  );
  assert.equal(output.kind, "quiz");
  assert.equal(output.writingStyle, WRITING_STYLE);
  assert.ok(output.floor.some((rule) => /repeat/iu.test(rule)));
  assert.ok(output.floor.some((rule) => /one correct option/iu.test(rule)));
  assert.ok(output.warnings.some((rule) => /longer/iu.test(rule)));
  assert.equal(getHouseStandard.courseOf({ kind: "quiz" }), null);
});

await test("get_house_standard asks for more than remembering, as our own quiz writer does", async () => {
  const { guidance } = await getHouseStandard.run(
    {} as ToolServices,
    actor,
    { kind: "quiz" },
    via,
  );
  for (const rule of [
    /two of every five questions/iu,
    /main ideas/iu,
    /explain a difficult word/iu,
    /never ask what the teacher said or did/iu,
  ])
    assert.ok(
      guidance.some((one) => rule.test(one)),
      `no rule for ${rule}`,
    );
});

await test("checkQuiz: a repeat of a live question and a broken shape are errors", () => {
  const result = checkQuiz(
    [
      question("What does `setTimeout` do"),
      question("Which run first?", 2),
      question("Is Node single threaded?"),
    ],
    [LIVE],
  );
  assert.equal(result.ok, false);
  assert.deepEqual(
    result.errors.map((issue) => issue.index),
    [0, 1],
  );
  assert.match(result.errors[1]!.message, /Question 2/u);
});

await test("check_quiz reads the lesson's live questions", async () => {
  const { services, calls } = fakes();
  const output = await checkQuizTool.run(
    services,
    actor,
    { courseId: COURSE, lessonId: LESSON, questions: [question(LIVE)] },
    via,
  );
  assert.equal(output.ok, false);
  assert.equal(calls.length, 0);
  assert.equal(checkQuizTool.kind, "read");
});

await test("save_quiz_draft with gate errors saves nothing and returns them", async () => {
  const { services, calls } = fakes();
  const output = await saveQuizDraft.run(
    services,
    actor,
    {
      courseId: COURSE,
      lessonId: LESSON,
      questions: [question("Fresh one?"), question(LIVE)],
    },
    via,
  );
  assert.equal(output.saved, false);
  assert.equal(output.quizId, null);
  assert.equal(output.check.errors.length, 1);
  assert.deepEqual(calls, []);
  assert.equal(saveQuizDraft.kind, "change");
});

await test("save_quiz_draft on a lesson with no quiz attaches a new draft quiz", async () => {
  const { services, calls } = fakes();
  const output = await saveQuizDraft.run(
    services,
    actor,
    {
      courseId: COURSE,
      lessonId: LESSON,
      title: "Timers check",
      questions: [question("Fresh one?"), question("Another?")],
    },
    via,
  );
  assert.equal(output.saved, true);
  assert.equal(output.quizId, "new-quiz");
  assert.deepEqual(calls, [
    "create:Timers check:2",
    "publish:new-quiz:draft",
    `assign:${COURSE}:${LESSON}:v1`,
  ]);
});

await test("save_quiz_draft on a lesson with a quiz adds to its draft version only", async () => {
  const { services, calls } = fakes({ quizId: "live-quiz" });
  const output = await saveQuizDraft.run(
    services,
    actor,
    {
      courseId: COURSE,
      lessonId: LESSON,
      questions: [question("Fresh one?"), question("Another?")],
    },
    via,
  );
  assert.equal(output.saved, true);
  assert.equal(output.quizId, "live-quiz");
  // Added to the editable version; never published or attached again.
  assert.deepEqual(calls, [
    "add:live-quiz:Fresh one?",
    "add:live-quiz:Another?",
  ]);
});

await test("check_quiz refuses a true/false question with other than exactly one correct option", () => {
  const trueFalse = (right: number): CreateQuizQuestionRequest => ({
    questionType: "true_false",
    prompt: `Is this right ${right}?`,
    points: 1,
    options: ["True", "False"].map((text, index) => ({
      text,
      isCorrect: index < right,
    })),
  });
  for (const right of [0, 2]) {
    const result = checkQuiz([trueFalse(right)], []);
    assert.equal(result.ok, false, `${right} right`);
    assert.equal(result.errors[0]!.index, 0);
  }
  assert.equal(checkQuiz([trueFalse(1)], []).ok, true);
});

await test("save_quiz_draft on a lecture with no quiz checks quiz.publish before creating anything", async () => {
  for (const denied of ["quiz.publish", "quiz.settings.update"]) {
    const { services, calls } = fakes({ denied });
    await assert.rejects(
      saveQuizDraft.run(
        services,
        actor,
        {
          courseId: COURSE,
          lessonId: LESSON,
          questions: [question("Fresh one?")],
        },
        via,
      ),
      (error: AppError) => error.statusCode === 403,
    );
    assert.deepEqual(calls, [], denied);
  }
});

await test("a question says which part of the video it comes from, and the draft keeps it", async () => {
  const { source: _source, ...bare } = question("Fresh one?");
  const input = { courseId: COURSE, lessonId: LESSON };
  const missing = fakes();
  const refused = await saveQuizDraft.run(
    missing.services,
    actor,
    { ...input, questions: [question("Right?"), bare] },
    via,
  );
  assert.equal(refused.saved, false);
  assert.deepEqual(
    refused.check.errors.map((issue) => issue.index),
    [1],
  );
  assert.deepEqual([...missing.calls, ...missing.kept], []);

  const right = fakes({ quizId: "live-quiz" });
  await saveQuizDraft.run(
    right.services,
    actor,
    { ...input, questions: [question("Right?")] },
    via,
  );
  assert.deepEqual(right.kept, [
    {
      kind: "quiz",
      ...input,
      itemId: "live-quiz",
      withoutTranscript: false,
      sources: [{ item: "Right?", from: 10, to: 50 }],
    },
  ]);
});

await test("a lecture with no transcript is written only when the person asked for it", async () => {
  const input = {
    courseId: COURSE,
    lessonId: LESSON,
    questions: [question("Fresh one?")],
  };
  const { services, kept } = fakes({ lines: [] });
  const refused = await saveQuizDraft.run(services, actor, input, via);
  assert.match(refused.check.errors[0]!.message, /no transcript yet/u);
  const saved = await saveQuizDraft.run(
    services,
    actor,
    { ...input, withoutTranscript: true },
    via,
  );
  assert.equal(saved.saved, true);
  assert.equal(
    (kept[0] as { withoutTranscript: boolean }).withoutTranscript,
    true,
  );
});
