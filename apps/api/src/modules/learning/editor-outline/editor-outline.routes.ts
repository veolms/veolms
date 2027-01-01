import {
  editorCourseParamsSchema,
  editorCoursesSchema,
  editorLabFilesSchema,
  editorLabParamsSchema,
  editorOutlineSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { answerNotModified } from "../../../lib/not-modified.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createAccessService } from "../../access/access.service.ts";
import { createAuthContext } from "../../auth/shared/auth.context.ts";
import { createCourseService } from "../../courses/course/course.service.ts";
import { learnerCheckOptions } from "../../coding-practice/check/check-options.ts";
import { createLearnerService } from "../../coding-practice/learner/learner.service.ts";
import { createLearningActivityCredit } from "../../learning-progress/index.ts";
import { createLearningProgressService } from "../../learning-progress/learning-progress.service.ts";
import { createAttemptService } from "../../quizzes/attempts/attempt.service.ts";
import { createEditorOutlineController } from "./editor-outline.controller.ts";
import { createEditorOutlineService } from "./editor-outline.service.ts";

const editorOutlineRoutes: RoutePlugin = async (app, options) => {
  const auth = createAuthContext(options);
  const courseService = createCourseService({
    database: options.database,
    services: options.services,
  });
  const accessService = createAccessService();
  const service = createEditorOutlineService({
    database: options.database,
    courseService,
    accessService,
    learningProgressService: createLearningProgressService({
      database: options.database,
      services: options.services,
    }),
    coding: createLearnerService({
      database: options.database,
      getAcademyId: async () =>
        (await auth.setupService.getAcademy())?.id ?? null,
      authService: auth.authService,
      courseService,
      accessService,
      activityCredit: createLearningActivityCredit({
        database: options.database,
        clock: options.clock,
      }),
      ...learnerCheckOptions(app.log),
    }),
    quizzes: createAttemptService({
      database: options.database,
      getAcademyId: async () =>
        (await auth.setupService.getAcademy())?.id ?? null,
      authService: auth.authService,
      courseService,
      accessService,
    }),
  });
  const controller = createEditorOutlineController({ service });
  // A browser session or the extension's own token: the only learner
  // routes (with the notifications stream) that take the token.
  const browserOrEditor = [
    auth.middleware.authenticate,
    auth.middleware.requireUserOrEditor,
  ];

  app.get(
    "/editor/courses",
    {
      preHandler: browserOrEditor,
      onSend: answerNotModified,
      schema: {
        operationId: "listEditorCourses",
        tags: ["Editor"],
        summary: "The courses the VS Code extension's tree shows",
        description:
          "The signed-in learner's courses: every published or archived course they hold access to.",
        response: {
          200: jsonResponse("The learner's courses.", editorCoursesSchema),
          401: errorResponse("Authentication required."),
        },
      },
    },
    controller.listCourses,
  );

  app.get(
    "/editor/courses/:courseId/outline",
    {
      preHandler: browserOrEditor,
      onSend: answerNotModified,
      schema: {
        operationId: "getEditorCourseOutline",
        tags: ["Editor"],
        summary: "A course's sections and lessons for the VS Code extension",
        description:
          "Each lesson says whether the learner may open it (the rule the player applies), whether they finished it, whether it has notes, and the quiz they may take on it. Lessons are numbered as the website addresses them.",
        params: editorCourseParamsSchema,
        response: {
          200: jsonResponse("The course outline.", editorOutlineSchema),
          401: errorResponse("Authentication required."),
          403: errorResponse("The learner does not hold this course."),
          404: errorResponse("No such course."),
        },
      },
    },
    controller.getOutline,
  );

  app.get(
    "/editor/labs/:assignmentId/files",
    {
      preHandler: browserOrEditor,
      onSend: answerNotModified,
      schema: {
        operationId: "getEditorLabFiles",
        tags: ["Editor"],
        summary:
          "A lab's starter files and the learner's draft, for the VS Code extension",
        description:
          "Only what the extension may put on disk: visible starter files and the learner's saved draft. Tests, hidden support files and the solution are never sent. Online-only labs (web, react) are refused. The lesson lock is the player's.",
        params: editorLabParamsSchema,
        response: {
          200: jsonResponse("The lab's files.", editorLabFilesSchema),
          400: errorResponse("The lab runs online only."),
          401: errorResponse("Authentication required."),
          403: errorResponse("The learner may not open this lesson."),
          404: errorResponse("No such lab."),
        },
      },
    },
    controller.getLabFiles,
  );
};

export default editorOutlineRoutes;
