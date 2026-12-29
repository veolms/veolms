import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingActionDraftSchema } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { z } from "zod";
import { defineTool, type AnyTool } from "./registry.ts";
import type { ReadToolServices, ToolServices } from "./tool-services.ts";
import { createToolRunnerDeps } from "./tools.ts";

const unused = async () => {
  throw new Error("not called");
};

await test("a confirm job's services hold no method that writes", () => {
  const built = {
    database: { insertInto: unused },
    storage: null,
    courseService: {
      findCourseById: unused,
      getCourseContent: unused,
      getLessonDescription: unused,
      listMyCourses: unused,
      findLessonById: unused,
      deleteCourse: unused,
    },
    confusion: { summaryFor: unused },
    quizAuthoring: {
      createQuizWithQuestions: unused,
      publish: unused,
      addQuestion: unused,
    },
    quizAssignments: { assign: unused },
    actAs: () => ({ get: unused, send: unused }),
    runEstimate: unused,
  } as unknown as Parameters<typeof createToolRunnerDeps>[1];
  const { readServices } = createToolRunnerDeps({} as Kysely<Database>, built);
  assert.deepEqual(Object.keys(readServices).sort(), [
    "assertCanManage",
    "assertShownWhole",
    "courseService",
    "deletedPart",
    "fileName",
    "justSent",
    "learner",
    "learnersAmong",
    "lessonFlags",
    "lessonQuizId",
    "livePrompts",
    "openImports",
    "readAs",
    "refundedSoFar",
    "runEstimate",
    "storedFiles",
    "supportTicket",
    "writtenByStaff",
  ]);
  assert.deepEqual(Object.keys(readServices.readAs({ id: "x", roles: [] })), [
    "get",
  ]);
  assert.deepEqual(Object.keys(readServices.courseService).sort(), [
    "findCourseById",
    "findLessonById",
    "getCourseContent",
    "getLessonDescription",
    "listMyCourses",
  ]);
});

await test("the typecheck refuses a confirm job that writes, and a job that does not say if its answer is untrusted", () => {
  const draft = {
    courseId: "c",
    input: {},
    stamp: "s",
    summary: "s",
    pageSummary: "s",
    proof: false,
  };
  const writer = defineTool({
    name: "save_quiz_draft",
    kind: "confirm",
    untrusted: false,
    door: "courses_change",
    action: "publish_course",
    ownership: { by: "registry" },
    input: z.strictObject({ courseId: z.string() }),
    output: pendingActionDraftSchema,
    permission: "course.publish",
    courseOf: (input) => input.courseId,
    run: async (services: ToolServices, actor) => {
      await services.quizAuthoring.publish(actor, "quiz", "draft");
      return draft;
    },
  });
  // @ts-expect-error a confirm job gets ReadToolServices, which cannot publish
  const tools: readonly AnyTool<ToolServices, ReadToolServices>[] = [writer];

  // @ts-expect-error untrusted is required
  defineTool({
    name: "get_house_standard",
    kind: "read",
    door: "get_house_standard",
    ownership: { by: "none", why: "test" },
    input: z.strictObject({}),
    output: z.object({}),
    permission: "course.read",
    courseOf: () => null,
    run: async () => ({}),
  });
  assert.equal(tools.length, 1);
});
