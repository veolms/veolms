import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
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

const FETCH_TIMEOUT_MS = 5_000;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;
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

type LinkPreviewData = z.infer<typeof linkPreviewDataSchema>;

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

function isPrivateIp(address: string): boolean {
  const normalized = address.toLowerCase();
  if (normalized.startsWith("::ffff:")) {
    return isPrivateIp(normalized.slice(7));
  }
  const version = isIP(normalized);
  if (version === 4) {
    const parts = normalized.split(".").map(Number);
    const [a = 0, b = 0] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    if (normalized === "::1" || normalized === "::") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
    if (normalized.startsWith("fe80:")) return true;
    return false;
  }
  return true;
}

async function assertPublicHttpUrl(rawUrl: string): Promise<URL | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return null;
  }
  if (isIP(host)) {
    return isPrivateIp(host) ? null : parsed;
  }
  try {
    const resolved = await lookup(host, { all: true, verbatim: true });
    if (resolved.length === 0) return null;
    if (resolved.some((record) => isPrivateIp(record.address))) return null;
    return parsed;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x110000
        ? String.fromCodePoint(n)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 && n < 0x110000
        ? String.fromCodePoint(n)
        : "";
    })
    .trim();
}

function extractMeta(html: string, names: string[]): string | null {
  const lowered = new Set(names.map((name) => name.toLowerCase()));
  const tagRegex = /<meta\s+[^>]*>/gi;
  for (const match of html.matchAll(tagRegex)) {
    const tag = match[0];
    const keyMatch = tag.match(/(?:property|name)\s*=\s*["']([^"']+)["']/i);
    if (!keyMatch?.[1] || !lowered.has(keyMatch[1].toLowerCase())) continue;
    const contentMatch = tag.match(/content\s*=\s*["']([^"']*)["']/i);
    if (!contentMatch?.[1]) continue;
    const value = decodeHtmlEntities(contentMatch[1]);
    if (value) return value;
  }
  return null;
}

function extractTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match?.[1]) return null;
  const value = decodeHtmlEntities(match[1].replace(/\s+/g, " "));
  return value || null;
}

function resolveSafeImageUrl(
  rawImage: string | null,
  baseUrl: URL,
): string | null {
  if (!rawImage) return null;
  try {
    const resolved = new URL(rawImage, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

async function readLimitedText(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return (await response.text()).slice(0, MAX_HTML_BYTES);
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_HTML_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    const remaining = MAX_HTML_BYTES - total;
    chunks.push(
      value.byteLength > remaining ? value.slice(0, remaining) : value,
    );
    total += Math.min(value.byteLength, remaining);
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder("utf-8", { fatal: false }).decode(
    Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))),
  );
}

async function fetchLinkPreview(
  rawUrl: string,
): Promise<LinkPreviewData | null> {
  let currentUrl = await assertPublicHttpUrl(rawUrl);
  if (!currentUrl) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    for (let attempt = 0; attempt <= MAX_REDIRECTS; attempt++) {
      const response = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "User-Agent": "VeoLMS-LinkPreview/1.0",
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location || attempt === MAX_REDIRECTS) return null;
        const nextUrl = await assertPublicHttpUrl(
          new URL(location, currentUrl).toString(),
        );
        if (!nextUrl) return null;
        currentUrl = nextUrl;
        continue;
      }

      if (!response.ok) return null;
      const contentType = response.headers.get("content-type") ?? "";
      if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
        return null;
      }

      const html = await readLimitedText(response);
      const title =
        extractMeta(html, ["og:title", "twitter:title"]) ?? extractTitle(html);
      const description = extractMeta(html, [
        "og:description",
        "twitter:description",
        "description",
      ]);
      const siteName =
        extractMeta(html, ["og:site_name"]) ??
        currentUrl.hostname.replace(/^www\./i, "");
      const imageUrl = resolveSafeImageUrl(
        extractMeta(html, ["og:image", "twitter:image", "twitter:image:src"]),
        currentUrl,
      );

      if (!title && !description && !imageUrl) return null;

      return {
        url: currentUrl.toString(),
        siteName: siteName ? siteName.slice(0, 80) : null,
        title: title ? title.slice(0, 200) : null,
        description: description ? description.slice(0, 320) : null,
        imageUrl,
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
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
