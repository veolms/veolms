import { z } from "zod";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../../authorization/index.ts";
import {
  chatTags as tags,
  perUser,
  requireChatEnabled,
} from "../shared/chat.http.ts";
import { createPreviewCache } from "./link-preview.cache.ts";
import { fetchLinkPreview } from "./link-preview.fetch.ts";

const linkPreviewQuerySchema = z.object({
  url: z.string().url().max(2048),
});

const linkPreviewDataSchema = z.object({
  url: z.string(),
  siteName: z.string().nullable(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  imageUrl: z.string().nullable(),
});

const linkPreviewResponseSchema = z.object({
  preview: linkPreviewDataSchema.nullable(),
});

const readPreview = createPreviewCache(fetchLinkPreview);

const linkPreviewRoutes: RoutePlugin = async (app, options) => {
  const { signedIn } = createPermissionPreHandlers(options.database);

  app.get(
    "/chat/link-preview",
    {
      config: { rateLimit: perUser(60, "1 minute") },
      preHandler: [...signedIn, requireChatEnabled],
      schema: {
        operationId: "getChatLinkPreview",
        tags,
        summary: "Fetch OpenGraph preview metadata for a link in chat",
        querystring: linkPreviewQuerySchema,
        response: {
          200: jsonResponse("Link preview metadata", linkPreviewResponseSchema),
          400: errorResponse("Invalid URL"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Not allowed"),
        },
      },
    },
    async (request, reply) => {
      const { url } = request.query as z.infer<typeof linkPreviewQuerySchema>;
      return reply.send({ preview: await readPreview(url) });
    },
  );
};

export default linkPreviewRoutes;
