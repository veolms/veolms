import type { IncomingMessage } from "node:http";

import type { Plugin } from "vite";

const FILE = "editor/site.json";
const PATH = `/${FILE}`;

/**
 * Publishes `/editor/site.json` (`{ "apiBaseUrl": ... }`): where this site's
 * API is, from the same value the app calls it with (VITE_API_BASE_URL).
 * The VS Code extension reads it when a site is added, because a deployed
 * site keeps its API on another origin and the extension would otherwise
 * guess `<site>/v1`. Never taken from a link: the extension asks the site.
 *
 * An absolute base is published as it is. A relative one (`/v1`, the Vite
 * proxy in development) becomes `<origin>/v1` when the origin is known: the
 * request's own (dev and preview servers) or VITE_SITE_URL (a build). A build
 * that knows neither publishes the path, and the extension reads it against
 * the site it asked.
 *
 * Built into the client files, so it is an asset like any other: the
 * Cloudflare Worker (which only answers what has no file) never sees it.
 */
export function editorSiteInfoPlugin({
  apiBaseUrl,
  siteOrigin,
}: {
  apiBaseUrl: string;
  siteOrigin?: string;
}): Plugin {
  const absolute = /^https?:\/\//u.test(apiBaseUrl);
  const body = (origin: string | undefined) =>
    `${JSON.stringify({
      apiBaseUrl: `${absolute || !origin ? "" : origin}${apiBaseUrl}`.replace(
        /\/+$/u,
        "",
      ),
    })}\n`;

  /** The address the visitor used, for the servers that have no VITE_SITE_URL. */
  const originOf = (request: IncomingMessage, protocol: string) =>
    request.headers.host ? `${protocol}://${request.headers.host}` : undefined;

  const answer =
    (protocol: string) =>
    (
      request: IncomingMessage,
      response: import("node:http").ServerResponse,
      next: () => void,
    ) => {
      if (request.url?.split("?")[0] !== PATH) return next();
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.end(body(originOf(request, protocol)));
    };

  return {
    name: "veo-editor-site-info",
    configureServer(server) {
      server.middlewares.use(
        answer(server.config.server.https ? "https" : "http"),
      );
    },
    configurePreviewServer(server) {
      server.middlewares.use(
        answer(server.config.preview.https ? "https" : "http"),
      );
    },
    generateBundle() {
      if (this.environment?.config.build.ssr) return;
      this.emitFile({
        type: "asset",
        fileName: FILE,
        source: body(siteOrigin),
      });
    },
  };
}
