/**
 * Staff's own AI apps (Claude, Codex, Gemini), connected by a browser
 * sign-in or a personal key (chat-first design 2.3, 2.4). A connection is
 * one person's, does only what its scopes allow, and works on `/mcp` only.
 */
import crypto from "node:crypto";
import type {
  AiConnection,
  AiConnectionScope,
  AllAiConnectionsResponse,
  VeoAiDoor,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { AppError } from "../../../lib/errors.ts";
import { isTaAccount } from "../../ta-accounts/index.ts";
import type { ToolActor } from "../../veo-ai/tools/registry.ts";
import { listConnectionCalls } from "../../veo-ai/tools/tool-calls.repository.ts";
import type { SessionService } from "../session/session.service.ts";
import { hashToken } from "../shared/auth.utils.ts";
import type { Executor } from "../shared/repository.types.ts";
import * as repository from "./ai-connections.repository.ts";
import { connectionEnd, isLive, mayConnect } from "./connection-rules.ts";

export const OAUTH_TOKEN_PREFIX = "veo_mcp_";
export const KEY_PREFIX = "veo_key_";
const ACCESS_TOKEN_SECONDS = 3600;
const CALLS_SHOWN = 50;

const secret = (prefix: string) =>
  `${prefix}${crypto.randomBytes(32).toString("base64url")}`;

export interface NewConnection {
  userId: string;
  appName: string;
  scopes: readonly AiConnectionScope[];
  /** When the person passed the passkey or code check for it. */
  mfaAt: Date;
}

export function presentConnection(
  row: repository.AiConnectionRow,
): AiConnection {
  return {
    id: row.id,
    appName: row.app_name,
    kind: row.kind,
    checked: row.checked,
    // A checked app's id is the address of the file on its own website.
    checkedFrom:
      row.checked && row.client_id ? new URL(row.client_id).hostname : null,
    returnHost: row.return_host,
    scopes: row.scopes as AiConnectionScope[],
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    endsAt: connectionEnd(row).toISOString(),
  };
}

export function createAiConnectionService({
  database,
  sessionService,
  now = () => new Date(),
}: {
  database: Kysely<Database>;
  sessionService: Pick<SessionService, "editorUserFor" | "userHasAnyMfaFactor">;
  now?: () => Date;
}) {
  /** The person as they are now, and whether they may connect an AI app. */
  async function accountState(userId: string) {
    // `true`: a connection was made with a passkey or code check.
    const [user, helper, hasMfaFactor] = await Promise.all([
      sessionService.editorUserFor(userId, true),
      isTaAccount(database, userId),
      sessionService.userHasAnyMfaFactor(userId),
    ]);
    const roles = user?.roles ?? [];
    return {
      roles,
      state: mayConnect({ roles, isTaAccount: helper, hasMfaFactor }),
    };
  }

  /**
   * The person behind a connection that still works. One that is over, or
   * whose person may no longer connect, is revoked on the spot.
   */
  async function liveRoles(
    row: repository.AiConnectionRow,
  ): Promise<readonly string[] | null> {
    if (row.revoked_at) return null;
    if (isLive(row, now())) {
      const { roles, state } = await accountState(row.user_id);
      if (state === "ok") return roles;
    }
    await revoke(row.user_id, row.id);
    return null;
  }

  async function createConnection(
    input: NewConnection & {
      clientId: string;
      returnHost: string;
      checked: boolean;
    },
    executor: Executor = database,
  ) {
    return await repository.insertConnection(executor, {
      user_id: input.userId,
      client_id: input.clientId,
      app_name: input.appName,
      return_host: input.returnHost,
      kind: "oauth",
      checked: input.checked,
      scopes: [...input.scopes],
      last_mfa_at: input.mfaAt,
      created_at: now(),
    });
  }

  async function issueTokens(
    connection: Pick<repository.AiConnectionRow, "id" | "last_mfa_at">,
    executor: Executor = database,
  ) {
    const at = now();
    const end = connectionEnd(connection);
    const accessToken = secret(OAUTH_TOKEN_PREFIX);
    const refreshToken = secret(OAUTH_TOKEN_PREFIX);
    const accessEnd = new Date(
      Math.min(at.getTime() + ACCESS_TOKEN_SECONDS * 1000, end.getTime()),
    );
    await repository.deleteExpiredTokens(executor, connection.id, at);
    await repository.insertTokens(executor, connection.id, [
      { hash: hashToken(accessToken), kind: "access", expiresAt: accessEnd },
      { hash: hashToken(refreshToken), kind: "refresh", expiresAt: end },
    ]);
    return {
      accessToken,
      refreshToken,
      expiresIn: Math.floor((accessEnd.getTime() - at.getTime()) / 1000),
    };
  }

  /**
   * New tokens for a refresh token, which then no longer works; null when it
   * does not work. A token used a second time ends the whole connection: two
   * parties hold it, and one of them stole it.
   */
  async function rotate(refreshToken: string, clientId: string) {
    const hash = hashToken(refreshToken);
    // Before the token is used up: if this read fails, the app can try again.
    const known = await repository.findByAnyToken(database, hash);
    if (!known || !(await liveRoles(known))) return null;
    const issued = await database.transaction().execute(async (trx) => {
      const id = await repository.consumeRefreshToken(
        trx,
        hash,
        clientId,
        now(),
      );
      const row = id && (await repository.findConnection(trx, id));
      return row ? await issueTokens(row, trx) : null;
    });
    if (!issued) {
      const stolen = await repository.findByReplacedToken(database, hash);
      if (stolen) await revoke(stolen.user_id, stolen.id);
    }
    return issued;
  }

  /** A personal key; the key itself is returned here once and never again. */
  async function createKey(
    input: NewConnection,
    executor: Executor,
  ): Promise<{ key: string; connection: AiConnection }> {
    const key = secret(KEY_PREFIX);
    const row = await repository.insertConnection(executor, {
      user_id: input.userId,
      app_name: input.appName,
      kind: "key",
      scopes: [...input.scopes],
      last_mfa_at: input.mfaAt,
      created_at: now(),
    });
    await repository.insertTokens(executor, row.id, [
      { hash: hashToken(key), kind: "key", expiresAt: connectionEnd(row) },
    ]);
    return { key, connection: presentConnection(row) };
  }

  /** Who a token on `/mcp` belongs to, checked again on every call. */
  async function authenticate(
    raw: string,
  ): Promise<{ connectionId: string; actor: ToolActor } | null> {
    if (!raw.startsWith(OAUTH_TOKEN_PREFIX) && !raw.startsWith(KEY_PREFIX))
      return null;
    const row = await repository.findByCallToken(
      database,
      hashToken(raw),
      now(),
    );
    const roles = row && (await liveRoles(row));
    if (!row || !roles) return null;
    await repository.touchConnection(database, row.id, now());
    return {
      connectionId: row.id,
      actor: {
        id: row.user_id,
        roles,
        connectionId: row.id,
        scopes: row.scopes,
      },
    };
  }

  /** Ends the person's own connection; false when they have no such one. */
  async function revoke(userId: string, id: string): Promise<boolean> {
    return await database
      .transaction()
      .execute((trx) => repository.revokeConnections(trx, userId, now(), id));
  }

  /** For admins: everyone's live connections. */
  async function listAll(): Promise<AllAiConnectionsResponse["connections"]> {
    const rows = await repository.listAllConnections(database);
    return rows
      .filter((row) => isLive(row, now()))
      .map((row) => ({
        ...presentConnection(row),
        staff: { id: row.user_id, name: row.staff_name },
      }));
  }

  /** For admins: ends anyone's. */
  async function revokeAny(id: string): Promise<boolean> {
    const found = await repository.findConnection(database, id);
    return found ? await revoke(found.user_id, id) : false;
  }

  async function listMine(userId: string): Promise<AiConnection[]> {
    const rows = await repository.listConnections(database, userId);
    return rows.filter((row) => isLive(row, now())).map(presentConnection);
  }

  /** The newest calls of the person's own connection; 404 for any other. */
  async function recentCalls(userId: string, id: string) {
    const row = await repository.findConnection(database, id);
    if (row?.user_id !== userId) throw connectionNotFound();
    const calls = await listConnectionCalls(database, userId, id, CALLS_SHOWN);
    return calls.map(({ created_at, door, ...call }) => ({
      ...call,
      door: door as VeoAiDoor,
      createdAt: created_at.toISOString(),
    }));
  }

  return {
    accountState,
    createConnection,
    issueTokens,
    rotate,
    createKey,
    authenticate,
    revoke,
    listMine,
    listAll,
    revokeAny,
    recentCalls,
  };
}

export const connectionNotFound = () =>
  new AppError(404, "AI_CONNECTION_NOT_FOUND", "No such connection.");

export type AiConnectionService = ReturnType<typeof createAiConnectionService>;
