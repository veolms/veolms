import { config } from "../../../config.ts";
import { httpError } from "../../../lib/errors.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { mcpAddresses } from "./address.ts";

/** Outside `/v1`: AI apps are given `<API address>/mcp`. */
export const prefixOverride = "";

const mcpRoutes: RoutePlugin = async (app) => {
  if (!config.MCP_ENABLED) return;
  const { metadataUrl } = mcpAddresses(config);

  app.post(
    "/mcp",
    { config: { rawResponse: true }, schema: { hide: true } },
    async (_request, reply) =>
      reply
        .code(401)
        .header("WWW-Authenticate", `Bearer resource_metadata="${metadataUrl}"`)
        .send(
          httpError(401, "UNAUTHORIZED", "Sign in to ProCodrr first.").toJSON(),
        ),
  );
};

export default mcpRoutes;
