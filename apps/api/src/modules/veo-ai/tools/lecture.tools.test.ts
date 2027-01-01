import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../../../lib/errors.ts";
import { getConfusionSummary, getLectureMaterial } from "./lecture.tools.ts";
import type { ToolServices } from "./tool-services.ts";

const actor = { id: "11111111-1111-4111-8111-111111111111", roles: ["admin"] };
const COURSE = "22222222-2222-4222-8222-222222222222";
const LESSON = "33333333-3333-4333-8333-333333333333";

const courseService = {
  findCourseById: async () => ({
    id: COURSE,
    title: "Node",
    short_description: "",
    description: "",
  }),
  getCourseContent: async () => ({
    sections: [{ id: "s", title: "Basics", position: 1 }],
    lessons: [
      {
        id: LESSON,
        title: "Timers",
        section_id: "s",
        position: 1,
        content_type: "video",
        content_media_id: null,
        description: "",
      },
    ],
  }),
  getLessonDescription: async () => ({ description: "About timers." }),
  findLessonById: async (_course: string, lessonId: string) =>
    lessonId === LESSON ? { id: LESSON } : undefined,
};

await test("get_lecture_material is what buildLectureContext gives", async () => {
  const services = {
    database: {},
    storage: null,
    courseService,
  } as unknown as ToolServices;
  const output = await getLectureMaterial.run(
    services,
    actor,
    { courseId: COURSE, lessonId: LESSON },
    { via: "app" },
  );
  assert.equal(output.lessonTitle, "Timers");
  assert.equal(output.sectionTitle, "Basics");
  assert.equal(output.number, 1);
  assert.equal(output.thin, true);
  assert.match(output.text, /About timers\./u);
  assert.equal(getLectureMaterial.kind, "read");
});

await test("get_confusion_summary gives the saved summary only and never asks for a new one (no AI call)", async () => {
  const asked: unknown[] = [];
  const summary = {
    concepts: [
      {
        concept: "Event loop",
        confuses: "Timers first",
        comments: 3,
        wrongShare: null,
      },
    ],
    builtAt: "2026-12-22T10:00:00.000Z",
  };
  const services = {
    courseService,
    confusion: {
      summaryFor: async () => assert.fail("must not build a summary"),
      storedFor: async (...args: unknown[]) => {
        asked.push(args);
        return summary;
      },
    },
  } as unknown as ToolServices;
  const output = await getConfusionSummary.run(
    services,
    actor,
    { courseId: COURSE, lessonId: LESSON },
    { via: "app" },
  );
  assert.deepEqual(output, summary);
  assert.deepEqual(asked, [[LESSON, { toAiApp: false }]]);
});

await test("get_confusion_summary says when an AI app asks, so that only a shared summary goes out", async () => {
  const asked: unknown[] = [];
  const services = {
    courseService,
    confusion: {
      summaryFor: async () => assert.fail("must not build a summary"),
      storedFor: async (...args: unknown[]) => {
        asked.push(args);
        return { concepts: [], builtAt: null };
      },
    },
  } as unknown as ToolServices;
  for (const via of ["mcp", "app"] as const)
    await getConfusionSummary.run(
      services,
      actor,
      { courseId: COURSE, lessonId: LESSON },
      { via },
    );
  assert.deepEqual(asked, [
    [LESSON, { toAiApp: true }],
    [LESSON, { toAiApp: false }],
  ]);
});

await test("get_confusion_summary refuses a lesson of another course", async () => {
  const services = {
    courseService,
    confusion: {
      summaryFor: async () => assert.fail("must not be asked"),
    },
  } as unknown as ToolServices;
  await assert.rejects(
    getConfusionSummary.run(
      services,
      actor,
      { courseId: COURSE, lessonId: COURSE },
      { via: "app" },
    ),
    (error: AppError) =>
      error.statusCode === 404 && error.code === "LESSON_NOT_FOUND",
  );
});
