/** An AI app signing in the way Claude, Codex and Gemini do (OAuth, PKCE). */
import crypto from "node:crypto";

import type { FlowApp, FlowClient } from "./flow-app.ts";

export const RETURN_ADDRESS = "http://localhost:7777/oauth/callback";

export type OAuthAnswer = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  client_id?: string;
  redirect_uris?: string[];
  error?: string;
};

/** A form post to one of the `/oauth/*` addresses. */
export async function oauth(
  flow: FlowApp,
  path: "token" | "revoke",
  fields: Record<string, string>,
) {
  const answer = await flow
    .visitor()
    .request("POST", `/oauth/${path}`, new URLSearchParams(fields).toString(), {
      "content-type": "application/x-www-form-urlencoded",
    });
  return { ...answer, body: answer.body as OAuthAnswer };
}

export async function registerApp(
  flow: FlowApp,
  ...redirectUris: readonly string[]
) {
  const answer = await flow.visitor().post("/oauth/register", {
    client_name: "Gemini CLI MCP Client",
    redirect_uris: redirectUris.length ? redirectUris : [RETURN_ADDRESS],
    token_endpoint_auth_method: "none",
  });
  return { ...answer, body: answer.body as OAuthAnswer };
}

/** One sign-in attempt: what the consent page sends, and the app's secret. */
export async function startSignIn(flow: FlowApp) {
  const clientId = (await registerApp(flow)).body.client_id!;
  const verifier = crypto.randomBytes(32).toString("base64url");
  const request = {
    clientId,
    redirectUri: RETURN_ADDRESS,
    codeChallenge: crypto
      .createHash("sha256")
      .update(verifier)
      .digest("base64url"),
    codeChallengeMethod: "S256",
    resource: "https://api.flow.test/mcp",
    state: "st&te=1",
  };
  return { clientId, verifier, request };
}
export type SignInAttempt = Awaited<ReturnType<typeof startSignIn>>;

export const allow = (
  client: FlowClient,
  attempt: SignInAttempt,
  code: string | undefined,
  more: Record<string, unknown> = {},
) =>
  client.post<{ redirectTo: string }>("/v1/ai-connections/consent", {
    ...attempt.request,
    allow: true,
    write: true,
    confirm: true,
    ...(code === undefined ? {} : { proof: { kind: "code", code } }),
    ...more,
  });

/** The one-time code in the address the person is sent back to. */
export const codeIn = (redirectTo: string) =>
  new URL(redirectTo).searchParams.get("code")!;

export const swapCode = (
  flow: FlowApp,
  attempt: SignInAttempt,
  code: string,
  more: Record<string, string> = {},
) =>
  oauth(flow, "token", {
    grant_type: "authorization_code",
    code,
    client_id: attempt.clientId,
    redirect_uri: RETURN_ADDRESS,
    code_verifier: attempt.verifier,
    ...more,
  });
