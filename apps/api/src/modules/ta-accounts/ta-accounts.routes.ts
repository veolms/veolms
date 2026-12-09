import {
  createTaAccountRequestSchema,
  taAccountListResponseSchema,
  taAccountOfMainResponseSchema,
  taAccountParamsSchema,
  taAccountResponseSchema,
  taActivityQuerySchema,
  taActivityResponseSchema,
  taAdminSignInResponseSchema,
  taMainParamsSchema,
  updateTaAccountRequestSchema,
} from "@veolms/contracts";
import { z } from "zod";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createAuthService, createSessionService } from "../auth/index.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createTeamMailer, createTeamMembersService } from "../team/index.ts";
import { createTaAccountsController } from "./ta-accounts.controller.ts";
import { createTaAccountsService } from "./ta-accounts.service.ts";

const tags = ["Team"];

/**
 * TA accounts (TA_ROLE_PLAN.md §8): admins make one from a learner's
 * student page, link it to that learner, and suspend, relink or remove it.
 */
const taAccountsRoutes: RoutePlugin = async (app, options) => {
  const { database } = options;
  const { requires } = createPermissionPreHandlers(database);
  const controller = createTaAccountsController(
    createTaAccountsService({
      database,
      authService: createAuthService({
        database,
        storage: options.services.storage,
      }),
      sessionService: createSessionService({ database }),
      members: createTeamMembersService({
        database,
        mailer: createTeamMailer({
          database,
          email: options.services.email,
          log: app.log,
        }),
      }),
    }),
  );
  const denied = {
    401: errorResponse("Authentication required"),
    403: errorResponse("Missing permission"),
  };

  app.get(
    "/team/ta-accounts",
    {
      preHandler: requires("team.read"),
      schema: {
        operationId: "listTaAccounts",
        tags,
        summary: "List TA accounts",
        response: {
          200: jsonResponse("TA accounts.", taAccountListResponseSchema),
          ...denied,
        },
      },
    },
    controller.list,
  );

  app.get(
    "/team/ta-accounts/by-main/:mainUserId",
    {
      // The student page asks; whoever may give roles may make a TA.
      preHandler: requires(["student.read", "team.read"]),
      schema: {
        operationId: "getTaAccountOfLearner",
        tags,
        summary: "The TA account linked to a learner",
        description:
          "The TA account whose sign-in codes go to this learner, or null with the email a new one would be offered.",
        params: taMainParamsSchema,
        response: {
          200: jsonResponse(
            "TA account or null.",
            taAccountOfMainResponseSchema,
          ),
          ...denied,
        },
      },
    },
    controller.getByMain,
  );

  app.get(
    "/team/ta-accounts/:userId",
    {
      preHandler: requires("team.read"),
      schema: {
        operationId: "getTaAccount",
        tags,
        summary: "One TA account",
        params: taAccountParamsSchema,
        response: {
          200: jsonResponse("TA account.", taAccountResponseSchema),
          ...denied,
          404: errorResponse("Not found"),
        },
      },
    },
    controller.get,
  );

  app.post(
    "/team/ta-accounts",
    {
      preHandler: requires("role.assign"),
      schema: {
        operationId: "createTaAccount",
        tags,
        summary: "Make a learner a TA",
        description:
          "Creates a staff sign-in (its own email) for the learner, with the TA role. Its sign-in codes go to the learner's chats, never by email. The learner's name and picture are copied.",
        body: createTaAccountRequestSchema,
        response: {
          200: jsonResponse("The new TA account.", taAccountResponseSchema),
          400: errorResponse("Invalid request"),
          ...denied,
          404: errorResponse("Learner not found"),
          409: errorResponse("Email taken or learner already linked"),
        },
      },
    },
    controller.create,
  );

  app.patch(
    "/team/ta-accounts/:userId",
    {
      preHandler: requires("role.assign"),
      schema: {
        operationId: "updateTaAccount",
        tags,
        summary: "Change a TA account",
        description:
          "Rename it, copy the learner's name and picture again, link it to another learner (it is signed out), or suspend and resume it.",
        params: taAccountParamsSchema,
        body: updateTaAccountRequestSchema,
        response: {
          200: jsonResponse("The TA account.", taAccountResponseSchema),
          ...denied,
          404: errorResponse("Not found"),
          409: errorResponse("Learner already linked"),
        },
      },
    },
    controller.update,
  );

  app.delete(
    "/team/ta-accounts/:userId",
    {
      preHandler: requires("team.remove"),
      schema: {
        operationId: "removeTaAccount",
        tags,
        summary: "Remove a TA account",
        description:
          "Signs it out, takes its roles and closes it. Its posts stay. The learner keeps their own account.",
        params: taAccountParamsSchema,
        response: {
          200: jsonResponse("Removed.", z.object({ message: z.string() })),
          ...denied,
          404: errorResponse("Not found"),
        },
      },
    },
    controller.remove,
  );

  app.post(
    "/team/ta-accounts/:userId/admin-sign-in",
    {
      preHandler: requires("role.assign"),
      schema: {
        operationId: "requestTaAdminSignIn",
        tags,
        summary: "Sign in as this TA",
        description:
          "For the next 15 minutes this TA account's sign-in codes go to your own notices chat instead of its learner's, so you can sign in to it and see what it did. Logged in its activity. Not for accounts with more than the TA role.",
        params: taAccountParamsSchema,
        response: {
          200: jsonResponse("Where to sign in.", taAdminSignInResponseSchema),
          ...denied,
          404: errorResponse("Not found"),
          409: errorResponse("Suspended, unlinked or more than a TA"),
        },
      },
    },
    controller.requestAdminSignIn,
  );

  app.get(
    "/team/ta-accounts/:userId/activity",
    {
      preHandler: requires("team.read"),
      schema: {
        operationId: "listTaAccountActivity",
        tags,
        summary: "What a TA account did",
        description:
          "Sign-ins, codes sent and refused, discussion posts, and every change an admin made, newest first.",
        params: taAccountParamsSchema,
        querystring: taActivityQuerySchema,
        response: {
          200: jsonResponse("Activity.", taActivityResponseSchema),
          ...denied,
          404: errorResponse("Not found"),
        },
      },
    },
    controller.activity,
  );
};

export default taAccountsRoutes;
