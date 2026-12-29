/** Where AI apps connect and sign in, from the API's public address. */
export interface McpAddresses {
  /** The sign-in server's name: our origin. */
  issuer: string;
  /** The one address tokens are made for. */
  resource: string;
  /** The file that says where to sign in. */
  metadataUrl: string;
}

// shortcut: issuer must be an origin; add path-inserted well-known files when a
// deployment serves the API under a prefix.
export function mcpAddresses(config: {
  API_PUBLIC_URL?: string | undefined;
  API_PORT: number;
}): McpAddresses {
  const issuer = (
    config.API_PUBLIC_URL || `http://127.0.0.1:${config.API_PORT}`
  ).replace(/\/+$/u, "");
  return {
    issuer,
    resource: `${issuer}/mcp`,
    metadataUrl: `${issuer}/.well-known/oauth-protected-resource/mcp`,
  };
}
