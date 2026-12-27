import { z } from "zod";
import { thingUsesQuerySchema, thingUsesSchema } from "@veolms/contracts";
import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createCoursesContext } from "../shared/courses.context.ts";
import { createThingUsesController } from "./uses.controller.ts";
import { createThingUsesService } from "./uses.service.ts";

const usesRoutes: RoutePlugin = async (app, options) => {
  const ctx = createCoursesContext(options);
  const controller = createThingUsesController({
    service: createThingUsesService({ database: options.database }),
  });

  app.get(
    "/courses/:id/uses",
    {
      schema: {
        operationId: "getThingUses",
        tags: ["Course Curriculum"],
        summary: "What uses a quiz, lab, section, lesson or question",
        description:
          "Counts for the delete question: the notes and lessons that show the thing, what goes with it, and the learners who used it. Only rows that are not deleted count; a count that does not apply to the kind is 0. A quiz is counted in every course, since deleting it takes it out of all of them.",
        params: z.object({ id: z.uuid() }),
        querystring: thingUsesQuerySchema,
        response: {
          200: jsonResponse("What uses it", thingUsesSchema),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("The course, or the thing in it, is not found"),
        },
      },
      preHandler: ctx.authorize("course.curriculum.update", "course"),
    },
    controller.getThingUses,
  );
};

export default usesRoutes;
