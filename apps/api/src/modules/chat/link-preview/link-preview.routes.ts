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
import {
  fetchLinkPreview,
  type LinkPreviewData,
} from "./link-preview.fetch.ts";

const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;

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

interface CacheEntry {
  value: LinkPreviewData | null;
  expiresAt: number;
}

const previewCache = new Map<string, CacheEntry>();

function readCache(url: string): LinkPreviewData | null | undefined {
  const entry = previewCache.get(url);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    previewCache.delete(url);
    return undefined;
  }
  return entry.value;
}

function writeCache(url: string, value: LinkPreviewData | null): void {
  if (previewCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = previewCache.keys().next().value;
    if (oldest !== undefined) previewCache.delete(oldest);
  }
  previewCache.set(url, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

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
      const cached = readCache(url);
      if (cached !== undefined) {
        return reply.send({ preview: cached });
      }
      const preview = await fetchLinkPreview(url);
      writeCache(url, preview);
      return reply.send({ preview });
    },
  );
};

export default linkPreviewRoutes;
