import { normalizeIP } from "@fastify/rate-limit";
import {
  assistantAvatarResponseSchema,
  assistantProfileRequestSchema,
  assistantProfileResponseSchema,
  avatarUploadCompleteRequestSchema,
  avatarUploadPresignRequestSchema,
  avatarUploadPresignResponseSchema,
  veoAgentAnswerRequestSchema,
  veoAgentCardListResponseSchema,
  veoAgentCardParamsSchema,
  veoAgentConfirmRequestSchema,
  veoAgentCardResponseSchema,
  veoAgentConversationRequestSchema,
  veoAgentConversationResponseSchema,
  veoAgentEditRequestSchema,
  veoAgentFeatureParamsSchema,
  veoAgentFeatureRequestSchema,
  veoAgentFeaturesResponseSchema,
  veoAgentInfoResponseSchema,
  veoAgentReplyDraftResponseSchema,
  veoAgentRoomQuerySchema,
  veoAgentSupportPrefillSchema,
  veoAgentSupportTicketRequestSchema,
  veoAgentSupportTicketResponseSchema,
  veoAgentTicketParamsSchema,
  veoHelpAnswerApproveRequestSchema,
  veoHelpAnswerParamsSchema,
  veoHelpAnswerSaveRequestSchema,
  veoHelpAnswerTextSchema,
  veoHelpAnswersResponseSchema,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import { config } from "../../config.ts";
import { errorResponse, httpError } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createAiService } from "../ai/index.ts";
import { createAuthContext } from "../auth/shared/auth.context.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import {
  createChatAssistantBridge,
  createSonioxProvider,
} from "../chat/index.ts";
import { getChatRuntime } from "../chat/shared/chat.runtime.ts";
import { createSupportService } from "../support/support.service.ts";
import { createTaskChatSync } from "../tasks/tasks.chat-sync.ts";
import { createTasksService } from "../tasks/tasks.service.ts";
import { createVeoAdminController } from "./veo-agent.admin.controller.ts";
import { registerVeoAdminRoutes } from "./veo-agent.admin.routes.ts";
import { createVeoAgentController } from "./veo-agent.controller.ts";
import { createVeoConversations } from "./veo-agent.conversations.ts";
import { createVeoConversationsController } from "./veo-agent.conversations.controller.ts";
import { registerVeoConversationRoutes } from "./veo-agent.conversations.routes.ts";
import { createVeoCorrections } from "./veo-agent.corrections.ts";
import { createVeoAgentFeatures } from "./veo-agent.features.ts";
import { createVeoHelp } from "./veo-agent.help.ts";
import { readVeoOverview } from "./veo-agent.overview.ts";
import { createVeoAgentProfileService } from "./veo-agent.profile.ts";
import { createVeoAgentService } from "./veo-agent.service.ts";
import { QUIET_MS } from "./veo-agent.jobs.repository.ts";
import { startVeoAgentWorker } from "./veo-agent.worker.ts";

const perUser = (max: number, timeWindow: string) =>
  ({
    max,
    timeWindow,
    hook: "preHandler",
    keyGenerator: (request: FastifyRequest) =>
      request.user?.id ?? normalizeIP(request.ip),
  }) as const;

/** VEO_AGENT_ENABLED off: there is no agent to change. */
async function requireVeoAgentEnabled(): Promise<void> {
  if (!config.VEO_AGENT_ENABLED) {
    throw httpError(
      404,
      "VEO_AGENT_UNAVAILABLE",
      "The agent is not available.",
    );
  }
}

/**
 * The Veo Agent: a chat member for everyone. Its chat messages go through
 * normal chat; these routes only serve its cards (confirm, edit, answer,
 * cancel, undo, retry) and open the person's chat with it.
 */
const veoAgentRoutes: RoutePlugin = async (app, options) => {
  const { signedIn, requires } = createPermissionPreHandlers(options.database);
  const chatRuntime = getChatRuntime(app, options.database);
  const { authService } = createAuthContext(options);
  const ai = createAiService({ database: options.database, authService });
  const chat = createChatAssistantBridge(
    app,
    options.database,
    options.services.storage,
  );
  const service = createVeoAgentService({
    database: options.database,
    chat,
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
    transcriber: () =>
      config.SONIOX_API_KEY
        ? createSonioxProvider({
            apiKey: config.SONIOX_API_KEY,
            baseUrl: config.SONIOX_API_URL,
          })
        : null,
    wake: () => worker.wake(),
  });
  // A person's message in their own chat with the agent is saved together
  // with the job to read it; any server then reads it, in the chat's order.
  const worker = startVeoAgentWorker({
    database: options.database,
    read: service.readJob,
    giveUp: service.giveUpOnJob,
    isOn: () => config.VEO_AGENT_ENABLED,
    logger: app.log,
  });
  const toRead = new Set<string>();
  chatRuntime.directMessageSaving.push(async (trx, message) => {
    const saved = await service.saveJob(trx, message);
    if (saved === "quick") worker.wake(QUIET_MS);
    else if (saved) toRead.add(message.roomId);
  });
  chatRuntime.messageSentListeners.push(({ roomId }) => {
    if (toRead.delete(roomId)) worker.wake();
  });
  // An edited or deleted message: the drafts made from it are read again.
  chatRuntime.directMessageChanging.push(async (trx, message) => {
    if (await service.messageChanged(trx, message)) worker.wake(100);
  });
  app.addHook("onClose", () => worker.stop());

  const controller = createVeoAgentController({
    service,
    features: createVeoAgentFeatures(options.database),
    help: createVeoHelp(options.database),
    profile: createVeoAgentProfileService({
      database: options.database,
      chat,
      auth: authService,
    }),
  });
  const tags = ["Veo Agent"];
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
        summary: "Whether you can use the Veo Agent, and your chat with it",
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
        summary: "Open your chat with the Veo Agent",
        body: veoAgentConversationRequestSchema,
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
    body?: typeof veoAgentConfirmRequestSchema,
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
          ...(body ? { body } : {}),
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
    veoAgentConfirmRequestSchema,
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

  app.post(
    "/veo-agent/tickets/:ticketId/draft-reply",
    {
      config: { rateLimit: perUser(10, "1 minute") },
      preHandler: [...preHandler, requireVeoAgentEnabled],
      schema: {
        operationId: "draftVeoAgentReply",
        tags,
        summary: "Draft a reply to a ticket, for a team member to check",
        params: veoAgentTicketParamsSchema,
        response: {
          200: jsonResponse(
            "The draft; nothing is sent",
            veoAgentReplyDraftResponseSchema,
          ),
          403: errorResponse("Not switched on, or not theirs to answer"),
          422: errorResponse("Nothing usable was written"),
          ...common,
        },
      },
    },
    controller.draftReply,
  );

  app.get(
    "/veo-agent/cards/:cardId/support-prefill",
    {
      preHandler,
      schema: {
        operationId: "getVeoAgentSupportPrefill",
        tags,
        summary: "What the support form is filled with for a card",
        description: "Only for a message the agent could not read.",
        params,
        response: {
          200: jsonResponse("Your words", veoAgentSupportPrefillSchema),
          409: errorResponse("The card is not in a state for this"),
          ...common,
        },
      },
    },
    controller.supportPrefill,
  );
  app.post(
    "/veo-agent/cards/:cardId/support-ticket",
    {
      config: { rateLimit: perUser(10, "1 hour") },
      preHandler,
      schema: {
        operationId: "sendVeoAgentSupportForm",
        tags,
        summary: "Send the support form in place of a card",
        params,
        body: veoAgentSupportTicketRequestSchema,
        response: {
          201: jsonResponse("The ticket", veoAgentSupportTicketResponseSchema),
          400: errorResponse("Invalid message or files"),
          409: errorResponse("The card is not in a state for this"),
          ...common,
        },
      },
    },
    controller.sendSupportForm,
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

  app.post(
    "/veo-agent/cards/:cardId/keep-together",
    {
      config: { rateLimit: perUser(20, "1 minute") },
      preHandler,
      schema: {
        operationId: "keepVeoAgentCardsTogether",
        tags,
        summary: "Make one card of those a message was split into",
        params,
        response: {
          200: card("The card, until the message is read again"),
          409: errorResponse("One of them was used already"),
          429: errorResponse("Too many messages in the last hour"),
          ...common,
        },
      },
    },
    controller.keepTogether,
  );

  // Its settings are for admins only, to read as well as to change.
  const forAdmins = [
    ...requires("platform.settings.update"),
    requireVeoAgentEnabled,
  ];
  // The switches of its AI parts sit with the other AI settings.
  const features = jsonResponse("Switches", veoAgentFeaturesResponseSchema);
  app.get(
    "/veo-agent/features",
    {
      preHandler: forAdmins,
      schema: {
        operationId: "listVeoAgentFeatures",
        tags,
        summary: "The agent's AI parts and who each works for",
        response: {
          200: features,
          403: errorResponse("Not allowed"),
          ...common,
        },
      },
    },
    controller.listFeatures,
  );
  app.put(
    "/veo-agent/features/:feature",
    {
      config: { rateLimit: perUser(60, "1 minute") },
      preHandler: forAdmins,
      schema: {
        operationId: "setVeoAgentFeature",
        tags,
        summary: "Say who one of the agent's AI parts works for",
        params: veoAgentFeatureParamsSchema,
        body: veoAgentFeatureRequestSchema,
        response: {
          200: features,
          400: errorResponse("Invalid request"),
          403: errorResponse("Not allowed"),
          ...common,
        },
      },
    },
    controller.setFeature,
  );

  // Help answers: written and approved here, sent word for word.
  const helpLimit = { rateLimit: perUser(60, "1 minute") };
  const helpResponse = {
    200: jsonResponse("All help answers", veoHelpAnswersResponseSchema),
    400: errorResponse("Invalid request"),
    403: errorResponse("Not allowed"),
    409: errorResponse("Someone changed it meanwhile"),
    ...common,
  };
  const helpSchema = (operationId: string, summary: string) => ({
    operationId,
    tags,
    summary,
    response: helpResponse,
  });
  const answer = { params: veoHelpAnswerParamsSchema };
  app.get(
    "/veo-agent/help-answers",
    {
      preHandler: forAdmins,
      schema: helpSchema("listVeoHelpAnswers", "The agent's help answers"),
    },
    controller.listHelp,
  );
  app.post(
    "/veo-agent/help-answers",
    {
      config: helpLimit,
      preHandler: forAdmins,
      schema: {
        ...helpSchema("addVeoHelpAnswer", "Write a help answer (a draft)"),
        body: veoHelpAnswerTextSchema,
      },
    },
    controller.addHelp,
  );
  app.post(
    "/veo-agent/help-answers/starters",
    {
      config: helpLimit,
      preHandler: forAdmins,
      schema: helpSchema(
        "addVeoHelpStarters",
        "Add the built-in answers as drafts",
      ),
    },
    controller.addHelpStarters,
  );
  app.put(
    "/veo-agent/help-answers/:answerId",
    {
      config: helpLimit,
      preHandler: forAdmins,
      schema: {
        ...helpSchema("saveVeoHelpAnswer", "Change a help answer's draft"),
        ...answer,
        body: veoHelpAnswerSaveRequestSchema,
      },
    },
    controller.saveHelp,
  );
  app.post(
    "/veo-agent/help-answers/:answerId/approve",
    {
      config: helpLimit,
      preHandler: forAdmins,
      schema: {
        ...helpSchema("approveVeoHelpAnswer", "Let the agent send this draft"),
        ...answer,
        body: veoHelpAnswerApproveRequestSchema,
      },
    },
    controller.approveHelp,
  );
  app.post(
    "/veo-agent/help-answers/:answerId/withdraw",
    {
      config: helpLimit,
      preHandler: forAdmins,
      schema: {
        ...helpSchema("withdrawVeoHelpAnswer", "Stop sending this answer"),
        ...answer,
      },
    },
    controller.withdrawHelp,
  );
  app.delete(
    "/veo-agent/help-answers/:answerId",
    {
      config: helpLimit,
      preHandler: forAdmins,
      schema: {
        ...helpSchema("deleteVeoHelpAnswer", "Delete a help answer"),
        ...answer,
      },
    },
    controller.removeHelp,
  );

  registerVeoAdminRoutes(app, {
    controller: createVeoAdminController({
      corrections: createVeoCorrections(options.database),
      overview: (days) => readVeoOverview(options.database, days),
    }),
    preHandler: forAdmins,
    limit: helpLimit,
  });

  registerVeoConversationRoutes(app, {
    controller: createVeoConversationsController(
      createVeoConversations({
        database: options.database,
        chat,
        logger: app.log,
      }),
    ),
    preHandler: [
      ...requires(["support.manage", "platform.settings.update"], "academy"),
      requireVeoAgentEnabled,
    ],
    limit: { rateLimit: perUser(60, "1 minute") },
  });

  // Its name and photo: the same people who may change the assistant's.
  const adminPreHandler = [
    ...requires(["chat.manage", "platform.branding.update"], "academy"),
    requireVeoAgentEnabled,
  ];
  const adminErrors = { 403: errorResponse("Not allowed"), ...common };

  app.patch(
    "/veo-agent/profile",
    {
      config: { rateLimit: perUser(10, "1 minute") },
      preHandler: adminPreHandler,
      schema: {
        operationId: "renameVeoAgent",
        tags,
        summary: "Rename the agent",
        body: assistantProfileRequestSchema,
        response: {
          200: jsonResponse("Its new name", assistantProfileResponseSchema),
          ...adminErrors,
        },
      },
    },
    controller.rename,
  );

  app.post(
    "/veo-agent/avatar/presign",
    {
      config: { rateLimit: perUser(20, "1 minute") },
      preHandler: adminPreHandler,
      schema: {
        operationId: "presignVeoAgentAvatarUpload",
        tags,
        summary: "Obtain a pre-signed upload URL for the agent's photo",
        body: avatarUploadPresignRequestSchema,
        response: {
          200: jsonResponse(
            "Pre-signed avatar upload response.",
            avatarUploadPresignResponseSchema,
          ),
          400: errorResponse("A supported image file is required."),
          413: errorResponse("The file is too large."),
          ...adminErrors,
        },
      },
    },
    controller.presignAvatarUpload,
  );

  app.post(
    "/veo-agent/avatar/complete",
    {
      config: { rateLimit: perUser(20, "1 minute") },
      preHandler: adminPreHandler,
      schema: {
        operationId: "completeVeoAgentAvatarUpload",
        tags,
        summary: "Save the agent's uploaded profile photo",
        body: avatarUploadCompleteRequestSchema,
        response: {
          200: jsonResponse(
            "Profile photo updated.",
            assistantAvatarResponseSchema,
          ),
          400: errorResponse("File not found, mismatched, or invalid."),
          413: errorResponse("The file is too large."),
          ...adminErrors,
        },
      },
    },
    controller.completeAvatarUpload,
  );

  app.delete(
    "/veo-agent/avatar",
    {
      config: { rateLimit: perUser(20, "1 minute") },
      preHandler: adminPreHandler,
      schema: {
        operationId: "removeVeoAgentAvatar",
        tags,
        summary: "Remove the agent's custom profile photo",
        response: {
          200: jsonResponse(
            "Profile photo removed.",
            assistantAvatarResponseSchema,
          ),
          ...adminErrors,
        },
      },
    },
    controller.removeAvatar,
  );
};

export default veoAgentRoutes;
