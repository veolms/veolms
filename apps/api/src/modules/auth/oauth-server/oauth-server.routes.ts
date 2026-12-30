import {
  aiAppRegisterRequestSchema,
  aiAppRevokeRequestSchema,
  aiAppTokenRequestSchema,
} from "@veolms/contracts";
import type { FastifyError } from "fastify";
import { config } from "../../../config.ts";
import { perAddress } from "../../../lib/rate-limits.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { mcpAddresses } from "../../veo-ai/mcp/address.ts";
import { createAiConnectionService } from "../ai-connections/ai-connections.service.ts";
import { createAuthContext } from "../shared/auth.context.ts";
import { createOAuthService, OAuthError } from "./oauth-server.service.ts";

/** Outside `/v1`: the addresses the discovery file names. */
export const prefixOverride = "";

/** What an AI app itself calls. No cookie counts here, and answers and
 * errors have the standard's shape (RFC 6749, 7009, 7591), not ours. */
const oauthServerRoutes: RoutePlugin = async (app, options) => {
  if (!config.MCP_ENABLED) return;
  const { database } = options;
  const { sessionService } = createAuthContext(options);
  const oauth = createOAuthService({
    database,
    connections: createAiConnectionService({ database, sessionService }),
    resource: mcpAddresses(config).resource,
  });

  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_request, body, done) =>
      done(null, Object.fromEntries(new URLSearchParams(String(body)))),
  );
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("Cache-Control", "no-store");
  });
  app.setErrorHandler<FastifyError | OAuthError>((error, request, reply) => {
    if (error instanceof OAuthError)
      return reply
        .code(400)
        .send({ error: error.error, error_description: error.message });
    const status = error.statusCode ?? 500;
    if (status >= 500) {
      request.log.error({ err: error }, "AI app sign-in failed");
      return reply.code(500).send({
        error: "server_error",
        error_description: "Something went wrong.",
      });
    }
    return reply.code(status).send({
      error: status === 429 ? "temporarily_unavailable" : "invalid_request",
      error_description:
        status === 429 ? "Too many tries. Wait a little." : "Not readable.",
    });
  });
  const route = (max: number, timeWindow: string) => ({
    config: { rawResponse: true, rateLimit: perAddress(max, timeWindow) },
    schema: { hide: true },
  });

  app.post("/oauth/register", route(10, "1 hour"), async (request, reply) => {
    const body = aiAppRegisterRequestSchema.safeParse(request.body);
    if (!body.success)
      throw new OAuthError(
        "invalid_client_metadata",
        "Send redirect_uris: 1 to 10 addresses.",
      );
    const client = await oauth.register(
      body.data.client_name,
      body.data.redirect_uris,
    );
    return reply.code(201).send({
      client_id: client.id,
      client_id_issued_at: Math.floor(client.created_at.getTime() / 1000),
      client_name: client.name,
      redirect_uris: client.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  });

  // Nothing is checked or trusted here: our page asks the API about it all.
  app.get(
    "/oauth/authorize",
    { config: { rawResponse: true }, schema: { hide: true } },
    async (request, reply) => {
      const to = new URL("/connect", config.WEB_URL);
      to.search = request.raw.url?.split("?").slice(1).join("?") ?? "";
      return reply.redirect(to.href, 302);
    },
  );

  app.post("/oauth/token", route(120, "1 minute"), async (request) => {
    const body = aiAppTokenRequestSchema.safeParse(request.body);
    if (!body.success) {
      const grant = (request.body as { grant_type?: unknown } | null)
        ?.grant_type;
      throw grant === undefined ||
        grant === "authorization_code" ||
        grant === "refresh_token"
        ? new OAuthError("invalid_request", "Something is missing.")
        : new OAuthError("unsupported_grant_type", "Not offered here.");
    }
    const tokens = await oauth.token(body.data);
    return {
      access_token: tokens.accessToken,
      token_type: "Bearer",
      expires_in: tokens.expiresIn,
      refresh_token: tokens.refreshToken,
      ...("scope" in tokens ? { scope: tokens.scope } : {}),
    };
  });

  app.post("/oauth/revoke", route(120, "1 minute"), async (request) => {
    const body = aiAppRevokeRequestSchema.safeParse(request.body);
    if (body.success) await oauth.revokeToken(body.data.token);
    return {};
  });
};

export default oauthServerRoutes;
