/*
 * Runs only for requests that match no file in the static build.
 *
 * Cloudflare's built-in "single-page-application" handling answers every such
 * request with /index.html. Here that file is the prerendered home page, so a
 * lesson, dashboard or any other route without its own prerendered file was
 * served the home page's markup: the browser painted the guest home, React
 * failed to hydrate it as the requested route (error #418) and rebuilt the
 * page. Page navigations get the route-neutral application shell that the
 * build writes for exactly this purpose instead.
 */
import {
  oldCertificateRedirect,
  withCertificateMeta,
} from "./certificate-meta.js";
import { handleShortLink, mayBecomeShortLink } from "./short-links.js";
import { handleWhatsAppLink } from "./whatsapp-links.js";
import {
  allowEditorFraming,
  forbidFraming,
  isConsentPage,
  isEditorEmbed,
} from "../src/routing/securityHeaders.ts";

// Without ".html": the asset server redirects the .html path to this one,
// which cost a second fetch on every such page.
const SPA_SHELL_PATH = "/__spa-fallback";
const HOME_DOCUMENT_PATH = "/index.html";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // A missing build asset is a real 404. Answering it with HTML only turns
    // it into a module MIME-type error in the browser.
    if (url.pathname.startsWith("/assets/")) {
      return new Response("Not found", { status: 404 });
    }

    // Well-known URIs are probed by crawlers and agents to discover optional
    // resources (for example /.well-known/ai-catalog.json). One this site
    // does not publish has to be a 404, not an HTML page with status 200
    // that the prober then tries to parse as that resource.
    if (url.pathname.startsWith("/.well-known/")) {
      return new Response("Not found", { status: 404 });
    }

    // The build writes /editor/site.json (where the API is) for the VS Code
    // extension. If it is missing the extension has to be told so: HTML here
    // would be read as an answer that is not one.
    if (url.pathname === "/editor/site.json") {
      return new Response("Not found", { status: 404 });
    }

    // A certificate's old address, /certificate/<code>: now /verify/<code>.
    const moved = oldCertificateRedirect(request);
    if (moved) return moved;

    const whatsAppLink = await handleWhatsAppLink(request, env);
    if (whatsAppLink) return whatsAppLink;

    // A short link at this address (docs/short-links.md). Never for the
    // app's own pages; see short-links.js.
    const shortLink = await handleShortLink(request, env, ctx);
    if (shortLink) return shortLink;

    // Other file-like requests keep the previous behavior.
    const isPageNavigation = !/\.[A-Za-z0-9]{1,8}$/u.test(url.pathname);
    const documentPath = isPageNavigation ? SPA_SHELL_PATH : HOME_DOCUMENT_PATH;

    let response = await env.ASSETS.fetch(
      new Request(new URL(documentPath, url), {
        method: request.method === "HEAD" ? "HEAD" : "GET",
        headers: request.headers,
      }),
    );
    // The asset server may redirect an .html path to its extensionless form.
    const location = response.headers.get("Location");
    if (response.status >= 300 && response.status < 400 && location) {
      response = await env.ASSETS.fetch(
        new Request(new URL(location, url), {
          method: request.method === "HEAD" ? "HEAD" : "GET",
          headers: request.headers,
        }),
      );
    }
    const shell = new Response(response.body, {
      status: response.ok ? 200 : response.status,
      headers: response.headers,
    });
    // Allowing an AI app is never done inside a frame, the panel's included.
    if (isConsentPage(url)) forbidFraming(shell.headers);
    // A page shown inside the VS Code extension's panel may be framed by it.
    else if (isEditorEmbed(url)) allowEditorFraming(shell.headers);
    // The app shows "not found" here until a link is made: not a page for the
    // browser or an offline worker to keep and open again.
    if (isPageNavigation && (await mayBecomeShortLink(request, env))) {
      shell.headers.set("cache-control", "no-store");
    }
    // A certificate's page gets its own title and link-preview tags.
    return isPageNavigation
      ? await withCertificateMeta(request, env, shell)
      : shell;
  },
};
