import {
  avatarUploadCompleteRequestSchema,
  avatarUploadPresignRequestSchema,
  avatarUploadPresignResponseSchema,
  noticesSenderSchema,
  updateNoticesSenderRequestSchema,
  type AvatarUploadCompleteRequest,
  type AvatarUploadPresignRequest,
  type UpdateNoticesSenderRequest,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import { config } from "../../../config.ts";
import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createAcademyBrandService } from "../../academy/academy-brand.service.ts";
import { createAuthService } from "../../auth/index.ts";
import { createPermissionPreHandlers } from "../../authorization/index.ts";
import { registerNoticesSender } from "../../notices/index.ts";
import { chatTags as tags } from "../shared/chat.http.ts";
import { getChatRuntime } from "../shared/chat.runtime.ts";
import { createNoticesSenderService } from "./notices-sender.service.ts";
import { createChatNotices } from "./notices.service.ts";

/**
 * The academy's notices chat: hands chat's notices sender to the rest of
 * the API (TA sign-in codes), and lets chat managers change the name and
 * picture it shows (Chat settings).
 */
const noticesRoutes: RoutePlugin = async (app, options) => {
  const runtime = getChatRuntime(app, options.database);
  const notices = createChatNotices(runtime);
  registerNoticesSender(options.database, notices.sender);

  const service = createNoticesSenderService({
    database: options.database,
    notices,
    avatars: createAuthService({
      database: options.database,
      storage: options.services.storage,
    }),
    getAcademyBrand: createAcademyBrandService({ database: options.database })
      .getBrand,
    // The square "P" icon the web app ships (its home-screen icon).
    appIconUrl: new URL("/static/app-icon-192.png", config.WEB_URL).href,
  });
  // Not awaited: the API starts even if this fails; it is tried again at
  // the next start.
  void service.useAppIconByDefault().catch((error: unknown) => {
    app.log.warn({ err: error }, "Could not give the notices chat its icon");
  });
  const { requires } = createPermissionPreHandlers(options.database);
  const preHandler = requires("chat.manage");
  const common = {
    401: errorResponse("Authentication required"),
    403: errorResponse("Not allowed"),
  };

  app.get(
    "/chat/notices-sender",
    {
      preHandler,
      schema: {
        operationId: "getChatNoticesSender",
        tags,
        summary: "The notices chat's name and picture",
        description:
          "The name and picture account notices (a TA account's sign-in codes) are sent under. They start as the academy's name and the app's square icon.",
        response: {
          200: jsonResponse("The notices chat", noticesSenderSchema),
          ...common,
        },
      },
    },
    async () => await service.read(),
  );

  app.patch(
    "/chat/notices-sender",
    {
      preHandler,
      schema: {
        operationId: "updateChatNoticesSender",
        tags,
        summary: "Rename the notices chat, or give it the app icon again",
        body: updateNoticesSenderRequestSchema,
        response: {
          200: jsonResponse("The notices chat", noticesSenderSchema),
          ...common,
        },
      },
    },
    async (request: FastifyRequest<{ Body: UpdateNoticesSenderRequest }>) =>
      await service.update(request.body),
  );

  app.post(
    "/chat/notices-sender/avatar/presign",
    {
      preHandler,
      schema: {
        operationId: "presignChatNoticesSenderAvatar",
        tags,
        summary: "Upload URL for the notices chat's picture",
        body: avatarUploadPresignRequestSchema,
        response: {
          200: jsonResponse(
            "Pre-signed upload",
            avatarUploadPresignResponseSchema,
          ),
          400: errorResponse("A supported image file is required."),
          413: errorResponse("The file is too large."),
          ...common,
        },
      },
    },
    async (request: FastifyRequest<{ Body: AvatarUploadPresignRequest }>) =>
      await service.presignAvatar(request.body),
  );

  app.post(
    "/chat/notices-sender/avatar/complete",
    {
      preHandler,
      schema: {
        operationId: "completeChatNoticesSenderAvatar",
        tags,
        summary: "Use the uploaded picture for the notices chat",
        body: avatarUploadCompleteRequestSchema,
        response: {
          200: jsonResponse("The notices chat", noticesSenderSchema),
          400: errorResponse("File not found, mismatched, or invalid."),
          ...common,
        },
      },
    },
    async (request: FastifyRequest<{ Body: AvatarUploadCompleteRequest }>) =>
      await service.completeAvatar(request.body),
  );
};

export default noticesRoutes;
