import { normalizeIP } from "@fastify/rate-limit";
import {
  veoAgentAnswerRequestSchema,
  veoAgentCardListResponseSchema,
  veoAgentCardParamsSchema,
  veoAgentCardResponseSchema,
  veoAgentConversationResponseSchema,
  veoAgentEditRequestSchema,
  veoAgentInfoResponseSchema,
  veoAgentRoomQuerySchema,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createAiService } from "../ai/index.ts";
import { createAuthContext } from "../auth/shared/auth.context.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createChatAssistantBridge } from "../chat/index.ts";
import { getChatRuntime } from "../chat/shared/chat.runtime.ts";
import { createSupportService } from "../support/support.service.ts";
import { createTaskChatSync } from "../tasks/tasks.chat-sync.ts";
import { createTasksService } from "../tasks/tasks.service.ts";
import { createVeoAgentController } from "./veo-agent.controller.ts";
import { createVeoAgentService } from "./veo-agent.service.ts";

const perUser = (max: number, timeWindow: string) =>
  ({
    max,
    timeWindow,
    hook: "preHandler",
    keyGenerator: (request: FastifyRequest) =>
      request.user?.id ?? normalizeIP(request.ip),
  }) as const;

/**
 * The VeoLMS Agent: a chat member for everyone. Its chat messages go through
 * normal chat; these routes only serve its cards (confirm, edit, answer,
 * cancel, undo, retry) and open the person's chat with it.
 */
const veoAgentRoutes: RoutePlugin = async (app, options) => {
  const { signedIn } = createPermissionPreHandlers(options.database);
  const chatRuntime = getChatRuntime(app, options.database);
  const ai = createAiService({
    database: options.database,
    authService: createAuthContext(options).authService,
  });
  const service = createVeoAgentService({
    database: options.database,
    chat: createChatAssistantBridge(
      app,
      options.database,
      options.services.storage,
    ),
    ai,
    tasks: createTasksService({
      database: options.database,
      services: options.services,
      onChange: (change) => createTaskChatSync(chatRuntime).changed(change),
    }),
    support: createSupportService({
      database: options.database,
      services: options.services,
    }),
    logger: app.log,
  });
  // Every message sent in chat is offered to the agent; it ignores all but
  // a person's own messages in their chat with it.
  chatRuntime.messageSentListeners.push((event) => {
    void service.onMessage(event);
  });

  const controller = createVeoAgentController({ service });
  const tags = ["VeoLMS Agent"];
  const preHandler = [...signedIn];
  const common = {
    401: errorResponse("Authentication required"),
    404: errorResponse("Not found or not available"),
  };
  const card = (description: string) =>
    jsonResponse(description, veoAgentCardResponseSchema);

  app.get(
    "/veo-agent",
    {
      preHandler,
      schema: {
        operationId: "getVeoAgent",
        tags,
        summary: "Whether you can use the VeoLMS Agent, and your chat with it",
        response: {
          200: jsonResponse("The agent for you", veoAgentInfoResponseSchema),
          401: common[401],
        },
      },
    },
    controller.info,
  );

  app.post(
    "/veo-agent/conversation",
    {
      config: { rateLimit: perUser(30, "1 hour") },
      preHandler,
      schema: {
        operationId: "openVeoAgentConversation",
        tags,
        summary: "Open your chat with the VeoLMS Agent",
        response: {
          200: jsonResponse("Your chat", veoAgentConversationResponseSchema),
          ...common,
        },
      },
    },
    controller.open,
  );

  app.get(
    "/veo-agent/cards",
    {
      preHandler,
      schema: {
        operationId: "listVeoAgentCards",
        tags,
        summary: "The cards in your chat with the agent",
        querystring: veoAgentRoomQuerySchema,
        response: {
          200: jsonResponse("Cards", veoAgentCardListResponseSchema),
          ...common,
        },
      },
    },
    controller.list,
  );

  const params = veoAgentCardParamsSchema;
  app.get(
    "/veo-agent/cards/:cardId",
    {
      preHandler,
      schema: {
        operationId: "getVeoAgentCard",
        tags,
        summary: "One card",
        params,
        response: { 200: card("The card"), ...common },
      },
    },
    controller.get,
  );

  const action = (
    path: string,
    operationId: string,
    summary: string,
    handler: (typeof controller)["confirm" | "cancel" | "undo" | "retry"],
    max: number,
  ) =>
    app.post(
      `/veo-agent/cards/:cardId/${path}`,
      {
        config: { rateLimit: perUser(max, "1 minute") },
        preHandler,
        schema: {
          operationId,
          tags,
          summary,
          params,
          response: {
            200: card("The card now"),
            400: errorResponse("Not allowed"),
            403: errorResponse("Not allowed"),
            409: errorResponse("The card is not in a state for this"),
            ...common,
          },
        },
      },
      handler,
    );
  action(
    "confirm",
    "confirmVeoAgentCard",
    "Make what the card shows",
    controller.confirm,
    20,
  );
  action(
    "cancel",
    "cancelVeoAgentCard",
    "Drop the card",
    controller.cancel,
    30,
  );
  action(
    "undo",
    "undoVeoAgentCard",
    "Take back what was just made",
    controller.undo,
    20,
  );
  action(
    "retry",
    "retryVeoAgentCard",
    "Read the message again",
    controller.retry,
    10,
  );

  app.patch(
    "/veo-agent/cards/:cardId",
    {
      config: { rateLimit: perUser(60, "1 minute") },
      preHandler,
      schema: {
        operationId: "editVeoAgentCard",
        tags,
        summary: "Change a card before confirming",
        params,
        body: veoAgentEditRequestSchema,
        response: {
          200: card("The card now"),
          400: errorResponse("Invalid change"),
          409: errorResponse("The card can no longer be edited"),
          ...common,
        },
      },
    },
    controller.edit,
  );

  app.post(
    "/veo-agent/cards/:cardId/answer",
    {
      config: { rateLimit: perUser(60, "1 minute") },
      preHandler,
      schema: {
        operationId: "answerVeoAgentCard",
        tags,
        summary: "Press one of a question's buttons",
        params,
        body: veoAgentAnswerRequestSchema,
        response: {
          200: card("The card now"),
          400: errorResponse("Not one of the choices"),
          409: errorResponse("Already answered"),
          ...common,
        },
      },
    },
    controller.answer,
  );
};

export default veoAgentRoutes;
