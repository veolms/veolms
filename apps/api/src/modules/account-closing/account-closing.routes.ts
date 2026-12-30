import {
  studentDeactivateRequestSchema,
  studentUsernameParamsSchema,
} from "@veolms/contracts";
import { z } from "zod";

import { AppError, errorResponse } from "../../lib/errors.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { inProcessCaller } from "../../middlewares/in-process-caller.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { liveServiceFor } from "../live/live.factory.ts";
import { createAccountClosingController } from "./account-closing.controller.ts";
import { createAccountClosingService } from "./account-closing.service.ts";

/** A person at the website does this, never an AI acting for them. */
async function refuseAi(): Promise<void> {
  if (inProcessCaller()) {
    throw new AppError(403, "FORBIDDEN", "Do this on the website.");
  }
}

const accountClosingRoutes: RoutePlugin = async (app, options) => {
  const live = liveServiceFor(app, options);
  const controller = createAccountClosingController(
    createAccountClosingService({
      database: options.database,
      leaveLiveClasses: live.removeEverywhere,
    }),
  );
  const { requires, middleware } = createPermissionPreHandlers(
    options.database,
  );
  const mayDeactivate = [
    ...requires("student.deactivate"),
    middleware.requireSession,
    refuseAi,
  ];
  const refusals = {
    401: errorResponse("Authentication required"),
    403: errorResponse("Forbidden, or their own account"),
    404: errorResponse("Student not found"),
    409: errorResponse("On the team"),
  };

  app.post(
    "/students/:username/deactivate",
    {
      preHandler: mayDeactivate,
      schema: {
        operationId: "deactivateStudent",
        tags: ["Students"],
        summary: "Close a student's account; it can be restored",
        description:
          "Signs the student out everywhere. Until the account is restored they can't sign in, open courses or get messages. Nothing is erased. Team members are refused.",
        params: studentUsernameParamsSchema,
        body: studentDeactivateRequestSchema,
        response: { 204: z.undefined(), ...refusals },
      },
    },
    controller.deactivate,
  );

  app.post(
    "/students/:username/restore",
    {
      preHandler: mayDeactivate,
      schema: {
        operationId: "restoreStudent",
        tags: ["Students"],
        summary: "Open a deactivated student's account again",
        params: studentUsernameParamsSchema,
        response: { 204: z.undefined(), ...refusals },
      },
    },
    controller.restore,
  );
};

export default accountClosingRoutes;
