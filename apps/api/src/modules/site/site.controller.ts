import type {
  CreateSitePageRequest,
  PublishSitePageRequest,
  SaveSitePageDraftRequest,
  SiteLook,
  UpdateSitePageRequest,
} from "@veolms/contracts";
import { createHash } from "node:crypto";

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { dirname, join } from "node:path";

import {
  MOTION_SCRIPT,
  fontFilePackage,
  isSamplePhoto,
} from "@veolms/site-render";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { SiteService } from "./site.service.ts";

type PageRequest = FastifyRequest<{ Params: { pageId: string } }>;

/**
 * A live page may load nothing but its own inline styles and images, and
 * run only our motion script (allowed by its hash, so no other script can
 * run): no form posts, and other sites can't frame it. Live pages are
 * drawn by the running code on their first visit after a change, so the
 * script in them is always the one this hash is of.
 */
export const LIVE_PAGE_CSP = [
  "default-src 'none'",
  `script-src 'sha256-${createHash("sha256").update(MOTION_SCRIPT).digest("base64")}'`,
  "style-src 'unsafe-inline'",
  "img-src 'self' https: data:",
  // The site's chosen fonts, served by this API (GET /site/fonts/:file).
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join("; ");

const NOT_FOUND_PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page not found</title><meta name="robots" content="noindex"></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0"><p>This page isn’t available.</p></body></html>';

/** Whether the browser already holds this exact page. */
function alreadyHeld(header: string | string[] | undefined, etag: string) {
  const values = Array.isArray(header) ? header.join(",") : (header ?? "");
  return values
    .split(",")
    .map((value) => value.trim().replace(/^W\//u, ""))
    .some((value) => value === etag || value === "*");
}

/** Font files read once and kept: twelve fonts, a few hundred KB in all. */
const fontFiles = new Map<string, Promise<Buffer>>();

function fontFile(pkg: string, file: string): Promise<Buffer> {
  let loaded = fontFiles.get(file);
  if (!loaded) {
    loaded = readFile(
      fileURLToPath(import.meta.resolve(`${pkg}/files/${file}`)),
    );
    loaded.catch(() => fontFiles.delete(file));
    fontFiles.set(file, loaded);
  }
  return loaded;
}

/** Where site-render keeps its sample photos. */
const SAMPLES_DIR = join(
  dirname(fileURLToPath(import.meta.resolve("@veolms/site-render"))),
  "..",
  "assets",
  "samples",
);
const sampleFiles = new Map<string, Promise<Buffer>>();

export function createSiteController({ service }: { service: SiteService }) {
  return {
    getOverview: async () => await service.getOverview(),
    saveLook: async (request: FastifyRequest<{ Body: SiteLook }>) =>
      await service.saveLook(request.body, request.user?.id ?? null),
    undoLook: async (request: FastifyRequest) =>
      await service.undoLook(request.user?.id ?? null),
    listCourseCards: async () => await service.listCourseCards(),
    createPage: async (
      request: FastifyRequest<{ Body: CreateSitePageRequest }>,
      reply: FastifyReply,
    ) => {
      const page = await service.createPage(
        request.body,
        request.user?.id ?? null,
      );
      void reply.code(201);
      return page;
    },
    getPage: async (request: PageRequest) =>
      await service.getPage(request.params.pageId),
    updatePage: async (
      request: FastifyRequest<{
        Params: { pageId: string };
        Body: UpdateSitePageRequest;
      }>,
    ) => await service.updatePage(request.params.pageId, request.body),
    saveDraft: async (
      request: FastifyRequest<{
        Params: { pageId: string };
        Body: SaveSitePageDraftRequest;
      }>,
    ) => await service.saveDraft(request.params.pageId, request.body),
    publishPage: async (
      request: FastifyRequest<{
        Params: { pageId: string };
        Body: PublishSitePageRequest | undefined;
      }>,
    ) =>
      await service.publishPage(
        request.params.pageId,
        { baseRevision: request.body?.baseRevision },
        request.user?.id ?? null,
      ),
    restoreVersion: async (
      request: FastifyRequest<{
        Params: { pageId: string; versionId: string };
      }>,
    ) =>
      await service.restoreVersion(
        request.params.pageId,
        request.params.versionId,
      ),
    unpublishPage: async (request: PageRequest) =>
      await service.unpublishPage(request.params.pageId),
    duplicatePage: async (request: PageRequest, reply: FastifyReply) => {
      const page = await service.duplicatePage(
        request.params.pageId,
        request.user?.id ?? null,
      );
      void reply.code(201);
      return page;
    },
    deletePage: async (request: PageRequest) => {
      await service.deletePage(request.params.pageId);
      return { deleted: true as const };
    },
    listDeletedPages: async () => await service.listDeletedPages(),
    restoreDeletedPage: async (request: PageRequest) =>
      await service.restoreDeletedPage(request.params.pageId),
    /**
     * A font a site chose, by its file name. Only names in the site-render
     * font list are served, so no other file can be read this way.
     */
    showFont: async (
      request: FastifyRequest<{ Params: { file: string } }>,
      reply: FastifyReply,
    ) => {
      const pkg = fontFilePackage(request.params.file);
      if (!pkg) {
        return reply.code(404).header("Cache-Control", "no-store").send();
      }
      const body = await fontFile(pkg, request.params.file);
      return (
        reply
          .type("font/woff2")
          .header("Cache-Control", "public, max-age=31536000, immutable")
          // The editor (another address) previews pages with these fonts.
          .header("Access-Control-Allow-Origin", "*")
          .header("Cross-Origin-Resource-Policy", "cross-origin")
          .send(body)
      );
    },
    /**
     * A template's sample photo, by file name. Only the listed photos are
     * served, so no other file can be read this way.
     */
    showSample: async (
      request: FastifyRequest<{ Params: { file: string } }>,
      reply: FastifyReply,
    ) => {
      const { file } = request.params;
      if (!isSamplePhoto(file)) {
        return reply.code(404).header("Cache-Control", "no-store").send();
      }
      let body = sampleFiles.get(file);
      if (!body) {
        body = readFile(join(SAMPLES_DIR, file));
        body.catch(() => sampleFiles.delete(file));
        sampleFiles.set(file, body);
      }
      return reply
        .type("image/webp")
        .header("Cache-Control", "public, max-age=86400")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .send(await body);
    },
    showLivePage: async (
      request: FastifyRequest<{ Params: { slug: string } }>,
      reply: FastifyReply,
    ) => {
      const page = await service.getLivePage(request.params.slug);
      void reply
        .type("text/html; charset=utf-8")
        .header("Content-Security-Policy", LIVE_PAGE_CSP)
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "strict-origin-when-cross-origin");
      if (page === null) {
        return reply
          .code(404)
          .header("Cache-Control", "no-store")
          .send(NOT_FOUND_PAGE);
      }
      void reply
        // Always revalidated, so a publish shows at once; the ETag makes
        // that check cheap. A CDN in front can cache and purge by URL.
        .header("Cache-Control", "public, no-cache")
        .header("ETag", page.etag);
      if (alreadyHeld(request.headers["if-none-match"], page.etag)) {
        return reply.code(304).send();
      }
      return reply.send(page.html);
    },
  };
}
