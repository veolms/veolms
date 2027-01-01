import { z } from "zod";
import {
  courseForensicWatermarkSchema,
  updateCourseForensicWatermarkRequestSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";

import { createCoursesContext } from "../shared/courses.context.ts";
import { createForensicWatermarkController } from "./forensic-watermark.controller.ts";
import { createForensicWatermarkService } from "./forensic-watermark.service.ts";

const forensicWatermarkRoutes: RoutePlugin = async (app, options) => {
  const ctx = createCoursesContext(options);
  const service = createForensicWatermarkService({
    database: options.database,
    config: options.services.config,
  });
  const controller = createForensicWatermarkController({ service });

  app.get(
    "/courses/:id/forensic-watermark",
    {
      schema: {
        operationId: "getCourseForensicWatermark",
        tags: ["Course Configuration"],
        summary:
          "Whether the course's videos carry a per-viewer forensic watermark, and whether it can still be changed",
        params: z.object({ id: z.uuid() }),
        response: {
          200: jsonResponse(
            "Forensic watermark",
            courseForensicWatermarkSchema,
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Course not found"),
        },
      },
      preHandler: ctx.authorize("course.details.update", "course"),
    },
    controller.getForensicWatermark,
  );

  app.put(
    "/courses/:id/forensic-watermark",
    {
      schema: {
        operationId: "setCourseForensicWatermark",
        tags: ["Course Configuration"],
        summary:
          "Turn the course's forensic watermark on or off, before its first video",
        params: z.object({ id: z.uuid() }),
        body: updateCourseForensicWatermarkRequestSchema,
        response: {
          200: jsonResponse(
            "Forensic watermark",
            courseForensicWatermarkSchema,
          ),
          403: errorResponse("Forbidden - not permitted"),
          404: errorResponse("Course not found"),
          409: errorResponse(
            "The course has a video already, or Veo Media is not connected",
          ),
        },
      },
      preHandler: ctx.authorize("course.details.update", "course"),
    },
    controller.setForensicWatermark,
  );
};

export default forensicWatermarkRoutes;
