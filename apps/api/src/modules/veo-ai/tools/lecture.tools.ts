import {
  getConfusionSummaryInputSchema,
  getConfusionSummaryOutputSchema,
  getLectureMaterialInputSchema,
  getLectureMaterialOutputSchema,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { buildLectureContext } from "../context/lecture-context.ts";
import { defineTool } from "./registry.ts";
import type { ToolServices } from "./tool-services.ts";

/** The lesson, 404 unless it belongs to the course. */
export async function requireLesson(
  services: Pick<ToolServices, "courseService">,
  courseId: string,
  lessonId: string,
) {
  const lesson = await services.courseService.findLessonById(
    courseId,
    lessonId,
  );
  if (!lesson)
    throw new AppError(404, "LESSON_NOT_FOUND", "Course lesson not found.");
  return lesson;
}

/** The lecture as the AI recipes read it. */
export const getLectureMaterial = defineTool({
  name: "get_lecture_material",
  kind: "read",
  untrusted: true,
  door: "get_lecture_material",
  ownership: { by: "registry" },
  input: getLectureMaterialInputSchema,
  output: getLectureMaterialOutputSchema,
  permission: "course.read",
  courseOf: (input) => input.courseId,
  run: async (services: ToolServices, actor, input) =>
    await buildLectureContext(services, actor, input.courseId, input.lessonId),
});

/** What confuses the lecture's learners: concepts only, no learner text. */
export const getConfusionSummary = defineTool({
  name: "get_confusion_summary",
  kind: "read",
  untrusted: true,
  door: "get_confusion_summary",
  ownership: { by: "registry" },
  input: getConfusionSummaryInputSchema,
  output: getConfusionSummaryOutputSchema,
  permission: "course.read",
  courseOf: (input) => input.courseId,
  // The saved summary only: a read never makes a paid AI call (design 3.3).
  run: async (services: ToolServices, _actor, input, call) => {
    await requireLesson(services, input.courseId, input.lessonId);
    // No comment summary goes to an AI app until the share switch exists (P7).
    if (call.via === "mcp") return { concepts: [], builtAt: null };
    return await services.confusion.storedFor(input.lessonId);
  },
});
