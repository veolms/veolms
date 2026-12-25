import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { FastifyReply, FastifyRequest } from "fastify";
import { normalizeIP } from "@fastify/rate-limit";
import { config } from "../../../config.ts";
import { httpError } from "../../../lib/errors.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createAiConnectionService } from "../../auth/ai-connections/ai-connections.service.ts";
import { createAuthContext } from "../../auth/shared/auth.context.ts";
import { createVeoAiRunnerDeps } from "../tools/runner-deps.ts";
import { mcpAddresses } from "./address.ts";
import { createMcpServer } from "./server.ts";

/** Outside `/v1`: AI apps are given `<API address>/mcp`. */
export const prefixOverride = "";

/**
 * Where a staff person's own AI app calls VeoAI. Each request stands alone:
 * its token is checked again (person, role, second step, switch), and only
 * the `Authorization` header counts, never the cookie.
 */
const mcpRoutes: RoutePlugin = async (app, options) => {
  if (!config.MCP_ENABLED) return;
  const { issuer, resource, metadataUrl } = mcpAddresses(config);
  const ownOrigins = [issuer, config.WEB_URL].map((url) => new URL(url).origin);
  const { sessionService, platformSettings } = createAuthContext(options);
  const connections = createAiConnectionService({
    database: options.database,
    sessionService,
  });
  const deps = createVeoAiRunnerDeps(app, options);

  const refuse = (
    reply: FastifyReply,
    status: number,
    code: string,
    message: string,
  ) => reply.code(status).send(httpError(status, code, message).toJSON());

  type Caller = Awaited<ReturnType<typeof connections.authenticate>>;
  const callers = new WeakMap<FastifyRequest, Caller>();

  app.post(
    "/mcp",
    {
      preHandler: async (request, reply) => {
        reply.header("Cache-Control", "no-store");
        const { origin, authorization } = request.headers;
        // A web page that makes its visitor's browser call us.
        if (origin && !ownOrigins.includes(origin))
          return refuse(reply, 403, "FORBIDDEN", "Not from another website.");
        const token = /^Bearer (\S+)$/iu.exec(authorization ?? "")?.[1];
        if (token) callers.set(request, await connections.authenticate(token));
      },
      config: {
        rawResponse: true,
        rateLimit: {
          max: 60,
          timeWindow: "1 minute",
          // Counted once the token is known: per connection (many apps call
          // from one address), and per address for everyone else, who could
          // send a new made-up token each time.
          hook: "preHandler",
          keyGenerator: (request: FastifyRequest) =>
            callers.get(request)?.connectionId ?? normalizeIP(request.ip),
        },
      },
      schema: { hide: true },
    },
    async (request, reply) => {
      const caller = callers.get(request);
      if (!caller) {
        reply.header(
          "WWW-Authenticate",
          `Bearer resource_metadata="${metadataUrl}"`,
        );
        return refuse(reply, 401, "UNAUTHORIZED", "Sign in to ProCodrr first.");
      }
      if (!(await platformSettings.allowsAiApps()))
        return refuse(
          reply,
          403,
          "AI_APPS_OFF",
          "Connected AI apps are turned off.",
        );

      const server = createMcpServer({
        deps,
        actor: { ...caller.actor, ip: request.ip },
      });
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      try {
        const headers = new Headers();
        for (const name of ["accept", "content-type", "mcp-protocol-version"]) {
          const value = request.headers[name];
          if (typeof value === "string") headers.set(name, value);
        }
        const answer = await transport.handleRequest(
          new Request(resource, { method: "POST", headers }),
          { parsedBody: request.body },
        );
        const type = answer.headers.get("content-type");
        if (type) reply.header("Content-Type", type);
        return await reply.code(answer.status).send(await answer.text());
      } finally {
        await server.close();
      }
    },
  );

  // No stream and no session to end: the standard's answer for "not offered".
  app.route({
    method: ["GET", "DELETE"],
    url: "/mcp",
    config: { rawResponse: true },
    schema: { hide: true },
    handler: async (_request, reply) => {
      reply.header("Allow", "POST");
      return refuse(reply, 405, "METHOD_NOT_ALLOWED", "Use POST.");
    },
  });
};

export default mcpRoutes;
