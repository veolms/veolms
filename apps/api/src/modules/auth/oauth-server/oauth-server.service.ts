/**
 * Signing an AI app in with the browser (chat-first design 2.2): the app
 * introduces itself, its person allows it on our page, and the app swaps the
 * one-time code it gets back for tokens.
 */
import crypto from "node:crypto";
import type {
  AiConnectionScope,
  AiConsentPreviewRequest,
  AiAppTokenRequest,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { AppError } from "../../../lib/errors.ts";
import { secureCompare } from "../../../lib/secure-compare.ts";
import { findByAnyToken } from "../ai-connections/ai-connections.repository.ts";
import type { AiConnectionService } from "../ai-connections/ai-connections.service.ts";
import { publishConnected } from "../ai-connections/connected-notice.ts";
import { takeConnectionTurn } from "../ai-connections/connection-turns.ts";
import { hashToken } from "../shared/auth.utils.ts";
import type { Executor } from "../shared/repository.types.ts";
import { fetchClientMetadata } from "./client-metadata.ts";
import * as repository from "./oauth-server.repository.ts";
import {
  appLabel,
  isAllowedRedirect,
  isOnThisComputer,
  matchesRedirect,
} from "./redirect-rules.ts";

const CODE_MS = 60_000;
const DAY_MS = 24 * 3_600_000;
const NAME_LENGTH = 100;

/** A refusal in the standard's words, for the app and not for a person. */
export class OAuthError extends Error {
  readonly error: string;
  constructor(error: string, description: string) {
    super(description);
    this.error = error;
  }
}
const invalidGrant = () =>
  new OAuthError("invalid_grant", "Sign in again: this no longer works.");

const invalidRequest = (message: string) =>
  new AppError(400, "INVALID_CLIENT", message);

export function createOAuthService({
  database,
  connections,
  resource,
  fetchMetadata = fetchClientMetadata,
}: {
  database: Kysely<Database>;
  connections: Pick<
    AiConnectionService,
    "accountState" | "createConnection" | "issueTokens" | "rotate" | "revoke"
  >;
  /** The one address tokens are made for. */
  resource: string;
  fetchMetadata?: typeof fetchClientMetadata;
}) {
  /** An app that registers itself; its name is only its own claim. */
  // shortcut: rows of apps nobody ever allowed stay; remove old ones by a
  // background job if the table grows (10 an hour per address at most).
  async function register(name: string, asked: readonly string[]) {
    // One address we do not allow must not cost the app its good ones.
    const redirectUris = asked.filter(isAllowedRedirect);
    if (redirectUris.length === 0)
      throw new OAuthError(
        "invalid_redirect_uri",
        "Send an https address, or one on this computer.",
      );
    return await repository.saveClient(database, {
      id: `veo_client_${crypto.randomBytes(16).toString("base64url")}`,
      kind: "dcr",
      name: name.slice(0, NAME_LENGTH),
      redirectUris,
      fetchedAt: null,
    });
  }

  /** A registered app, or one known by its web file, read once a day. The
   * file is kept only when `keep`: anyone signed in may ask about any. */
  async function findClient(id: string, keep: boolean) {
    const saved = await repository.findClient(database, id);
    const age = Date.now() - (saved?.fetched_at?.getTime() ?? 0);
    if (saved && (saved.kind === "dcr" || age < DAY_MS)) return saved;
    if (!id.startsWith("https://")) throw invalidRequest("Unknown app.");
    const file = await fetchMetadata(id);
    if (keep)
      await repository.saveClient(database, {
        id,
        kind: "cimd",
        name: file.name,
        redirectUris: file.redirectUris,
        fetchedAt: new Date(),
      });
    return {
      id,
      kind: "cimd" as const,
      name: file.name,
      redirect_uris: file.redirectUris,
    };
  }

  /** The app and its return address, checked: a wrong one is never sent to. */
  async function checkAsk(
    ask: Pick<AiConsentPreviewRequest, "clientId" | "redirectUri" | "resource">,
    keep: boolean,
  ) {
    if (ask.resource !== undefined && ask.resource !== resource)
      throw invalidRequest("The app asks for another server.");
    const client = await findClient(ask.clientId, keep);
    if (
      !isAllowedRedirect(ask.redirectUri) ||
      !matchesRedirect(client.redirect_uris, ask.redirectUri)
    )
      throw invalidRequest("The app did not register this return address.");
    const url = new URL(ask.redirectUri);
    const label = appLabel({ ...client, redirectUri: ask.redirectUri });
    return {
      appName: client.name,
      returnHost: url.hostname,
      checked: label.checked,
      checkedFrom: label.checked ? label.host : null,
      onThisComputer: isOnThisComputer(ask.redirectUri),
    };
  }

  /** The code an allowed app swaps within a minute; only its hash is kept. */
  async function createCode(
    input: {
      userId: string;
      clientId: string;
      redirectUri: string;
      codeChallenge: string;
      scopes: readonly AiConnectionScope[];
      mfaAt: Date;
    },
    executor: Executor,
  ): Promise<string> {
    const code = crypto.randomBytes(32).toString("base64url");
    const now = Date.now();
    await repository.insertCode(
      executor,
      {
        code_hash: hashToken(code),
        client_id: input.clientId,
        user_id: input.userId,
        redirect_uri: input.redirectUri,
        code_challenge: input.codeChallenge,
        scopes: [...input.scopes],
        mfa_at: input.mfaAt,
        expires_at: new Date(now + CODE_MS),
      },
      new Date(now - DAY_MS),
    );
    return code;
  }

  type CodeSwap = Extract<
    AiAppTokenRequest,
    { grant_type: "authorization_code" }
  >;
  async function swapCode(request: CodeSwap) {
    const hash = hashToken(request.code);
    // The person may have lost the right since Allow.
    const owner = await repository.findCodeOwner(database, hash);
    if (!owner || (await connections.accountState(owner)).state !== "ok")
      throw invalidGrant();
    const made = await database.transaction().execute(async (trx) => {
      await takeConnectionTurn(trx, owner);
      const code = await repository.consumeCode(trx, hash, new Date());
      const challenge = crypto
        .createHash("sha256")
        .update(request.code_verifier)
        .digest("base64url");
      // Returned, not thrown: a wrong try uses the code up all the same.
      if (
        !code ||
        code.client_id !== request.client_id ||
        code.redirect_uri !== request.redirect_uri ||
        !secureCompare(challenge, code.code_challenge)
      )
        return null;
      const client = await repository.findClient(trx, code.client_id);
      if (!client) return null;
      const row = await connections.createConnection(
        {
          userId: code.user_id,
          appName: client.name,
          clientId: client.id,
          returnHost: new URL(code.redirect_uri).hostname,
          checked: appLabel({ ...client, redirectUri: code.redirect_uri })
            .checked,
          scopes: code.scopes as AiConnectionScope[],
          mfaAt: code.mfa_at,
        },
        trx,
      );
      await repository.setCodeConnection(trx, hash, row.id);
      await publishConnected(trx, code.user_id, {
        id: row.id,
        appName: row.app_name,
        returnHost: row.return_host,
      });
      const tokens = await connections.issueTokens(row, trx);
      return { ...tokens, scope: code.scopes.join(" ") };
    });
    if (made) return made;
    const stolen = await repository.findConnectionOfCode(database, hash);
    if (stolen) await connections.revoke(stolen.user_id, stolen.id);
    throw invalidGrant();
  }

  async function token(request: AiAppTokenRequest) {
    if (request.resource !== undefined && request.resource !== resource)
      throw new OAuthError("invalid_target", "Tokens are for /mcp only.");
    if (request.grant_type === "authorization_code")
      return await swapCode(request);
    const tokens = await connections.rotate(
      request.refresh_token,
      request.client_id,
    );
    if (!tokens) throw invalidGrant();
    return tokens;
  }

  /** Whoever holds a token of a connection may end it. */
  async function revokeToken(raw: string): Promise<void> {
    const found = await findByAnyToken(database, hashToken(raw));
    if (found) await connections.revoke(found.user_id, found.id);
  }

  return { register, checkAsk, createCode, token, revokeToken };
}

export type OAuthService = ReturnType<typeof createOAuthService>;
