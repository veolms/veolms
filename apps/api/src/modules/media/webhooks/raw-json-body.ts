import type { FastifyInstance } from "fastify";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

/**
 * Keeps the raw byte buffer beside the parsed JSON, for HMAC signature
 * checks of webhooks. Register it in the webhook's own route plugin rather
 * than app-wide: Fastify scopes content type parsers to the plugin (and its
 * children) they're registered in, so every other route in the API keeps
 * the default JSON parser instead of holding both the raw buffer and the
 * parsed body in memory on every request.
 */
export function keepRawJsonBody(app: FastifyInstance): void {
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (req, body: Buffer, done) => {
      req.rawBody = body;
      if (body.length === 0) {
        done(null, null);
        return;
      }
      try {
        const json = JSON.parse(body.toString("utf-8"));
        done(null, json);
      } catch (err: unknown) {
        const parseErr = (
          err instanceof Error ? err : new Error("Invalid JSON")
        ) as Error & {
          statusCode?: number;
        };
        parseErr.statusCode = 400;
        done(parseErr, undefined);
      }
    },
  );
}
