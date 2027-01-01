import {
  assistantAvatarResponseSchema,
  assistantCardListQuerySchema,
  assistantCardListResponseSchema,
  assistantCardParamsSchema,
  assistantCardResponseSchema,
  assistantConversationResponseSchema,
  assistantInfoResponseSchema,
  assistantOptionsRequestSchema,
  assistantOptionsResponseSchema,
  assistantProfileRequestSchema,
  assistantProfileResponseSchema,
  avatarUploadCompleteRequestSchema,
  avatarUploadPresignRequestSchema,
  avatarUploadPresignResponseSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../../authorization/index.ts";
import {
  assistantTags as tags,
  perPerson,
  requireAssistantEnabled,
} from "../shared/assistant.http.ts";
import { getAssistantRuntime } from "../shared/assistant.runtime.ts";
import { createConversationController } from "./conversation.controller.ts";
import { createConversationService } from "./conversation.service.ts";

const conversationRoutes: RoutePlugin = async (app, options) => {
  const { signedIn, requires } = createPermissionPreHandlers(options.database);
  const runtime = getAssistantRuntime(
    app,
    options.database,
    options.services.storage,
  );
  const controller = createConversationController({
    service: createConversationService(runtime),
  });
  const preHandler = [...signedIn, requireAssistantEnabled];
  const adminPreHandler = [
    ...requires(["chat.manage", "platform.branding.update"], "academy"),
    requireAssistantEnabled,
  ];
  const common = {
    401: errorResponse("Authentication required"),
    403: errorResponse("Not allowed to use the assistant"),
    404: errorResponse("Assistant turned off or not found"),
  };

  app.get(
    "/assistant",
    {
      preHandler,
      schema: {
        operationId: "getAssistant",
        tags,
        summary: "Whether you may use the assistant, and your chat with it",
        response: {
          200: jsonResponse(
            "The assistant for you",
            assistantInfoResponseSchema,
          ),
          ...common,
        },
      },
    },
    controller.info,
  );

  app.post(
    "/assistant/conversation",
    {
      config: { rateLimit: perPerson(20, "1 minute") },
      preHandler,
      schema: {
        operationId: "openAssistantConversation",
        tags,
        summary: "Open (or find) your private chat with the assistant",
        response: {
          200: jsonResponse(
            "Your chat with the assistant",
            assistantConversationResponseSchema,
          ),
          ...common,
        },
      },
    },
    controller.open,
  );

  app.get(
    "/assistant/cards",
    {
      preHandler,
      schema: {
        operationId: "listAssistantCards",
        tags,
        summary: "The status cards of your requests in your assistant chat",
        querystring: assistantCardListQuerySchema,
        response: {
          200: jsonResponse(
            "Status cards, newest first",
            assistantCardListResponseSchema,
          ),
          ...common,
        },
      },
    },
    controller.cards,
  );

  app.get(
    "/assistant/cards/:cardId",
    {
      preHandler,
      schema: {
        operationId: "getAssistantCard",
        tags,
        summary: "One status card (after a missed live change)",
        params: assistantCardParamsSchema,
        response: {
          200: jsonResponse("The card", assistantCardResponseSchema),
          ...common,
        },
      },
    },
    controller.card,
  );

  app.patch(
    "/assistant/options",
    {
      config: { rateLimit: perPerson(30, "1 minute") },
      preHandler,
      schema: {
        operationId: "setAssistantOptions",
        tags,
        summary: "Choose the model and effort for your next requests",
        body: assistantOptionsRequestSchema,
        response: {
          200: jsonResponse(
            "Your model and effort",
            assistantOptionsResponseSchema,
          ),
          400: errorResponse("This model isn't offered here"),
          ...common,
        },
      },
    },
    controller.setOptions,
  );

  app.patch(
    "/assistant/profile",
    {
      config: { rateLimit: perPerson(10, "1 minute") },
      preHandler: adminPreHandler,
      schema: {
        operationId: "renameAssistant",
        tags,
        summary: "Rename the assistant",
        body: assistantProfileRequestSchema,
        response: {
          200: jsonResponse(
            "The assistant's new name",
            assistantProfileResponseSchema,
          ),
          ...common,
        },
      },
    },
    controller.rename,
  );

  app.post(
    "/assistant/cards/:cardId/stop",
    {
      config: { rateLimit: perPerson(20, "1 minute") },
      preHandler,
      schema: {
        operationId: "stopAssistantCard",
        tags,
        summary: "Ask the assistant to stop a running request",
        params: assistantCardParamsSchema,
        response: {
          200: jsonResponse(
            "The request, now stopping",
            assistantCardResponseSchema,
          ),
          ...common,
        },
      },
    },
    controller.stop,
  );

  app.post(
    "/assistant/avatar/presign",
    {
      config: { rateLimit: perPerson(20, "1 minute") },
      preHandler: adminPreHandler,
      schema: {
        operationId: "presignAssistantAvatarUpload",
        tags,
        summary: "Obtain a pre-signed upload URL for the assistant's photo",
        body: avatarUploadPresignRequestSchema,
        response: {
          200: jsonResponse(
            "Pre-signed avatar upload response.",
            avatarUploadPresignResponseSchema,
          ),
          400: errorResponse("A supported image file is required."),
          413: errorResponse("The file is too large."),
          ...common,
        },
      },
    },
    controller.presignAvatarUpload,
  );

  app.post(
    "/assistant/avatar/complete",
    {
      config: { rateLimit: perPerson(20, "1 minute") },
      preHandler: adminPreHandler,
      schema: {
        operationId: "completeAssistantAvatarUpload",
        tags,
        summary: "Save the assistant's uploaded profile photo",
        body: avatarUploadCompleteRequestSchema,
        response: {
          200: jsonResponse(
            "Assistant profile photo updated.",
            assistantAvatarResponseSchema,
          ),
          400: errorResponse("File not found, mismatched, or invalid."),
          413: errorResponse("The file is too large."),
          ...common,
        },
      },
    },
    controller.completeAvatarUpload,
  );

  app.delete(
    "/assistant/avatar",
    {
      config: { rateLimit: perPerson(20, "1 minute") },
      preHandler: adminPreHandler,
      schema: {
        operationId: "removeAssistantAvatar",
        tags,
        summary: "Remove the assistant's custom profile photo",
        response: {
          200: jsonResponse(
            "Assistant profile photo removed.",
            assistantAvatarResponseSchema,
          ),
          ...common,
        },
      },
    },
    controller.removeAvatar,
  );
};

export default conversationRoutes;
