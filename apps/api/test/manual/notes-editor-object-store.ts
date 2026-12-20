/**
 * Object storage and CDN for the notes editor hand-check app, on one local
 * port, so a picture uploaded in the editor really goes up and shows again.
 *
 * The API in a test app keeps files in memory (fake-object-storage.ts): it
 * signs upload links as in production but nothing can receive them. This
 * server receives them, and serves the files back:
 *
 *   PUT  /<bucket>/<key>?X-Amz-...   the browser sends a picture to the upload
 *                                    link the API signed (refused for a link
 *                                    the API never signed)
 *   GET  /<bucket>/<key>?X-Amz-...   a signed read link (a learner's picture,
 *                                    from the notes media route)
 *   GET  /protected/...?t=<token>    a CDN link (staff's picture in the
 *                                    editor, from the media delivery route)
 *   GET  /videos/...                 the test video, handed to the journey
 *                                    tests' CDN (cdn-server.ts)
 *
 * Signatures and tokens are not checked: it runs on 127.0.0.1 for one person.
 */
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";

import type { FlowApp } from "../flows/setup/flow-app.ts";
import type { startCdnServer } from "../journeys/cdn-server.ts";

type TestCdn = Awaited<ReturnType<typeof startCdnServer>>;

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/** The storage key in a path, without its leading slash, decoded. */
function keyOf(path: string): string {
  return path
    .replace(/^\/+/u, "")
    .split("/")
    .map((segment) => decodeURIComponent(segment))
    .join("/");
}

export function startObjectStore(
  port: number,
  flow: FlowApp,
  options: { bucket: string; videos: TestCdn },
): Promise<Server> {
  const storage = flow.services.storage;
  const bucketPrefix = `/${options.bucket}/`;

  /** Sends a stored file, or 404 when there is none. */
  async function serve(
    key: string,
    method: string,
    response: ServerResponse,
    contentType?: string | null,
  ) {
    const file = await storage.getObject(key);
    if (!file) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type":
        contentType ?? file.contentType ?? "application/octet-stream",
      ...(file.contentLength !== undefined
        ? { "Content-Length": file.contentLength }
        : {}),
    });
    if (method === "HEAD") {
      response.end();
      return;
    }
    file.body.pipe(response);
  }

  const server = createServer(async (request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Cache-Control", "no-store");
    if (request.method === "OPTIONS") {
      response.setHeader(
        "Access-Control-Allow-Methods",
        "GET, HEAD, PUT, OPTIONS",
      );
      response.setHeader(
        "Access-Control-Allow-Headers",
        request.headers["access-control-request-headers"] ?? "*",
      );
      response.writeHead(204).end();
      return;
    }

    const method = request.method ?? "GET";
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    try {
      if (url.pathname.startsWith("/videos/")) {
        options.videos.server.emit("request", request, response);
        return;
      }

      if (url.pathname.startsWith(bucketPrefix)) {
        const key = keyOf(url.pathname.slice(bucketPrefix.length));
        if (!url.searchParams.has("X-Amz-Signature")) {
          response.writeHead(403).end("Only signed links are served.");
          return;
        }
        if (method === "PUT") {
          // Throws for a link the API never signed.
          flow.storage.upload(`http://127.0.0.1:${port}${request.url}`);
          const bytes = await readBody(request);
          flow.storage.put(
            key,
            bytes,
            request.headers["content-type"] ?? "application/octet-stream",
          );
          response.writeHead(200, { ETag: `"${bytes.length}"` }).end();
          return;
        }
        if (method === "GET" || method === "HEAD") {
          await serve(
            key,
            method,
            response,
            url.searchParams.get("response-content-type"),
          );
          return;
        }
      }

      if (
        (method === "GET" || method === "HEAD") &&
        /^\/(?:public|protected)\//u.test(url.pathname)
      ) {
        await serve(keyOf(url.pathname), method, response);
        return;
      }

      response.writeHead(404).end();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[store] ${method} ${url.pathname}: ${message}`);
      if (!response.headersSent) response.writeHead(400);
      response.end(message);
    }
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
