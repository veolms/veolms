import { z } from "zod";
import {
  assignmentChallengeResponseSchema,
  challengeBasicsResponseSchema,
  challengeEnrolmentSchema,
  challengeMeResponseSchema,
  challengeMockStartSchema,
  challengeOverviewResponseSchema,
  challengePatternsResponseSchema,
  challengeQuickCheckResponseSchema,
  courseChallengeResponseSchema,
  deviceTimeZoneSchema,
  myChallengesResponseSchema,
  patternPickRequestSchema,
  patternPickResponseSchema,
} from "@veolms/contracts";
import { createAccessService } from "../../access/access.service.ts";
import { createAuthContext } from "../../auth/shared/auth.context.ts";
import { createCourseService } from "../../courses/course/course.service.ts";
import {
  createLearningActivityCredit,
  createLearningDays,
} from "../../learning-progress/index.ts";
import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createChallengeGates } from "./challenge-gates.service.ts";
import { createQuickCheck } from "./challenge-quick-check.service.ts";
import { createChallengeRead } from "./challenge-read.service.ts";
import { createChallengeController } from "./challenge.controller.ts";

const tags = ["Coding practice"];
const slugParams = z.object({ slug: z.string().min(1).max(64) });
const phaseParams = slugParams.extend({ phaseKey: z.string().min(1).max(64) });
const dayParams = slugParams.extend({
  day: z.coerce.number().int().min(1).max(366),
});
const courseParams = z.object({ courseId: z.uuid() });
const assignmentParams = z.object({ assignmentId: z.uuid() });

const challengeRoutes: RoutePlugin = async (app, options) => {
  const { database, services, clock } = options;
  const auth = createAuthContext(options);
  const shared = {
    database,
    clock,
    courseService: createCourseService({ database, services }),
    accessService: createAccessService(),
    activityCredit: createLearningActivityCredit({ database, clock }),
  };
  const gates = createChallengeGates(shared);
  const controller = createChallengeController({
    gates,
    quickCheck: createQuickCheck({ ...shared, gates }),
    read: createChallengeRead({
      ...shared,
      learningDays: createLearningDays({ database, clock }),
    }),
  });
  const learner = auth.mfaVerified;
  const errors = {
    400: errorResponse("Invalid request"),
    401: errorResponse("Authentication required"),
    403: errorResponse("Forbidden"),
    404: errorResponse("Not found"),
    409: errorResponse("Conflict"),
  };

  app.get(
    "/challenges/me",
    {
      schema: {
        operationId: "listMyChallenges",
        tags,
        summary: "The challenges the learner has started",
        response: {
          200: jsonResponse("My challenges", myChallengesResponseSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.mine,
  );
  app.get(
    "/challenges/:slug",
    {
      schema: {
        operationId: "getChallengeOverview",
        tags,
        summary: "What a published challenge is; open to everyone",
        params: slugParams,
        response: {
          200: jsonResponse("The challenge", challengeOverviewResponseSchema),
          ...errors,
        },
      },
    },
    controller.overview,
  );
  app.get(
    "/challenges/:slug/me",
    {
      schema: {
        operationId: "getMyChallenge",
        tags,
        summary: "The learner's own challenge: up next, project, week, days",
        params: slugParams,
        querystring: z.object({ timeZone: deviceTimeZoneSchema }),
        response: {
          200: jsonResponse("My challenge", challengeMeResponseSchema),
          ...errors,
        },
      },
      preHandler: [...learner, shared.activityCredit.rememberTimeZone],
    },
    controller.me,
  );
  app.get(
    "/challenges/:slug/basics",
    {
      schema: {
        operationId: "getChallengeBasics",
        tags,
        summary: "The course before Day 1, as the challenge's first stage",
        params: slugParams,
        response: {
          200: jsonResponse("The first stage", challengeBasicsResponseSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.basics,
  );
  const quickCheckResponse = {
    200: jsonResponse("The quick check", challengeQuickCheckResponseSchema),
    ...errors,
  };
  app.get(
    "/challenges/:slug/quick-check",
    {
      schema: {
        operationId: "getChallengeQuickCheck",
        tags,
        summary: "The check that opens Day 1 without the course before it",
        params: slugParams,
        response: quickCheckResponse,
      },
      preHandler: learner,
    },
    controller.quickCheck,
  );
  app.post(
    "/challenges/:slug/quick-check",
    {
      schema: {
        operationId: "startChallengeQuickCheck",
        tags,
        summary: "Start the quick check: the server draws its questions",
        params: slugParams,
        response: quickCheckResponse,
      },
      preHandler: learner,
    },
    controller.startQuickCheck,
  );
  app.post(
    "/challenges/:slug/quick-check/finish",
    {
      schema: {
        operationId: "finishChallengeQuickCheck",
        tags,
        summary: "End the quick check; says which topics were missed",
        params: slugParams,
        response: quickCheckResponse,
      },
      preHandler: learner,
    },
    controller.finishQuickCheck,
  );
  app.get(
    "/challenges/:slug/patterns/me",
    {
      schema: {
        operationId: "getMyChallengePatterns",
        tags,
        summary: "The pattern map with what the learner has found",
        params: slugParams,
        response: {
          200: jsonResponse("My patterns", challengePatternsResponseSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.patterns,
  );
  app.post(
    "/challenges/:slug/start",
    {
      schema: {
        operationId: "startChallenge",
        tags,
        summary: "Start the challenge today; a second call changes nothing",
        params: slugParams,
        response: {
          200: jsonResponse("The start", challengeEnrolmentSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.start,
  );
  app.post(
    "/challenges/:slug/phases/:phaseKey/start",
    {
      schema: {
        operationId: "startChallengePhase",
        tags,
        summary: "Commit to a later part of the challenge",
        params: phaseParams,
        response: {
          200: jsonResponse("The start", challengeEnrolmentSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.startPhase,
  );
  app.post(
    "/challenges/:slug/days/:day/mock-start",
    {
      schema: {
        operationId: "startChallengeMock",
        tags,
        summary: "Start a timed day's clock; it starts only once",
        params: dayParams,
        response: {
          200: jsonResponse("The clock", challengeMockStartSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.startMock,
  );
  app.get(
    "/courses/:courseId/challenge/me",
    {
      schema: {
        operationId: "getCourseChallengeForMe",
        tags,
        summary: "The challenge a course holds, if any",
        params: courseParams,
        response: {
          200: jsonResponse("The challenge", courseChallengeResponseSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.ofCourse,
  );
  app.get(
    "/coding-assignments/:assignmentId/challenge",
    {
      schema: {
        operationId: "getAssignmentChallenge",
        tags,
        summary: "Where a lab sits in its challenge, if it is in one",
        params: assignmentParams,
        response: {
          200: jsonResponse("The place", assignmentChallengeResponseSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.ofAssignment,
  );
  app.post(
    "/coding-assignments/:assignmentId/pattern-pick",
    {
      schema: {
        operationId: "lockChallengePatternPick",
        tags,
        summary: "Lock in the pattern a hidden problem uses; only once",
        params: assignmentParams,
        body: patternPickRequestSchema,
        response: {
          200: jsonResponse("The locked pick", patternPickResponseSchema),
          ...errors,
        },
      },
      preHandler: learner,
    },
    controller.pick,
  );
};

export default challengeRoutes;
