import type {
  OAuthMetadata,
  OAuthProtectedResourceMetadata,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { AI_CONNECTION_SCOPES } from "@veolms/contracts";
import { config } from "../../../config.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { mcpAddresses } from "../../veo-ai/mcp/address.ts";

/** Outside `/v1`: the standards fix these addresses (RFC 8414, RFC 9728). */
export const prefixOverride = "";

const discoveryRoutes: RoutePlugin = async (app) => {
  if (!config.MCP_ENABLED) return;
  const { issuer, resource } = mcpAddresses(config);
  const options = { config: { rawResponse: true }, schema: { hide: true } };

  const protectedResource: OAuthProtectedResourceMetadata = {
    resource,
    authorization_servers: [issuer],
    scopes_supported: [...AI_CONNECTION_SCOPES],
    bearer_methods_supported: ["header"],
  };
  const authorizationServer: OAuthMetadata = {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    scopes_supported: [...AI_CONNECTION_SCOPES],
  };

  app.get(
    "/.well-known/oauth-protected-resource",
    options,
    async () => protectedResource,
  );
  app.get(
    "/.well-known/oauth-protected-resource/mcp",
    options,
    async () => protectedResource,
  );
  app.get(
    "/.well-known/oauth-authorization-server",
    options,
    async () => authorizationServer,
  );
};

export default discoveryRoutes;
