import crypto from "node:crypto";

import type { Executor } from "../shared/repository.types.ts";
import { hashToken } from "../shared/auth.utils.ts";
import { evictCachedUserSessions } from "../shared/session-auth-cache.ts";
import {
  consumeEmbedCodeRow,
  findLiveEditorToken,
  findLiveEditorTokenById,
  insertEditorToken,
  insertEmbedCode,
  revokeEditorTokenRow,
  revokeEmbedSessionsOfToken,
  touchEditorToken,
  type EditorCodePurpose,
  type LiveEditorToken,
} from "./editor-token.repository.ts";

export const EDITOR_TOKEN_PREFIX = "veo_ed_";
export const EDITOR_EMBED_CODE_TTL_MS = 60_000;
/** An editor signs in again after 90 days. */
export const EDITOR_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/** As for browser sessions: "last used" only needs to be this exact. */
const EDITOR_TOKEN_TOUCH_EVERY_MS = 15 * 60 * 1000;

const randomBase64Url = () => crypto.randomBytes(32).toString("base64url");

/** What the service needs from storage; tests swap in a fake. */
export interface EditorTokenStore {
  insertToken(input: {
    userId: string;
    tokenHash: string;
    label: string;
    mfaVerified: boolean;
    expiresAt: Date;
  }): Promise<{ id: string }>;
  findLiveToken(tokenHash: string, now: Date): Promise<LiveEditorToken | null>;
  findLiveTokenById(id: string, now: Date): Promise<LiveEditorToken | null>;
  touchToken(id: string, at: Date): Promise<void>;
  revokeToken(userId: string, id: string, at: Date): Promise<void>;
  /** Signs out the embedded pages' logins of a token (not the token). */
  revokeEmbedSessions(userId: string, tokenId: string, at: Date): Promise<void>;
  insertCode(input: {
    codeHash: string;
    userId: string;
    purpose: EditorCodePurpose;
    mfaVerified: boolean;
    tokenId: string | null;
    expiresAt: Date;
  }): Promise<void>;
  consumeCode(
    codeHash: string,
    purpose: EditorCodePurpose,
    now: Date,
  ): Promise<{
    userId: string;
    mfaVerified: boolean;
    tokenId: string | null;
  } | null>;
}

export function databaseEditorTokenStore(database: Executor): EditorTokenStore {
  return {
    insertToken: (input) => insertEditorToken(database, input),
    findLiveToken: (hash, now) => findLiveEditorToken(database, hash, now),
    findLiveTokenById: (id, now) => findLiveEditorTokenById(database, id, now),
    touchToken: (id, at) => touchEditorToken(database, id, at),
    revokeToken: async (userId, id, at) => {
      await revokeEditorTokenRow(database, userId, id, at);
      // The embedded pages' logins just ended; forget them at once.
      evictCachedUserSessions(userId);
    },
    revokeEmbedSessions: async (userId, tokenId, at) => {
      await revokeEmbedSessionsOfToken(database, tokenId, at);
      evictCachedUserSessions(userId);
    },
    insertCode: (input) => insertEmbedCode(database, input),
    consumeCode: (hash, purpose, now) =>
      consumeEmbedCodeRow(database, hash, purpose, now),
  };
}

export function createEditorTokenService(
  store: EditorTokenStore,
  now: () => Date = () => new Date(),
) {
  async function createCode(input: {
    userId: string;
    purpose: EditorCodePurpose;
    mfaVerified: boolean;
    tokenId: string | null;
  }): Promise<string> {
    const code = randomBase64Url();
    await store.insertCode({
      ...input,
      codeHash: hashToken(code),
      expiresAt: new Date(now().getTime() + EDITOR_EMBED_CODE_TTL_MS),
    });
    return code;
  }

  return {
    /**
     * `mfaVerified`: the login the token is made from had actually passed a
     * second factor (not merely had none to pass).
     */
    async createEditorToken(
      userId: string,
      label: string,
      options: { mfaVerified?: boolean } = {},
    ): Promise<{ token: string; id: string }> {
      const token = `${EDITOR_TOKEN_PREFIX}${randomBase64Url()}`;
      const { id } = await store.insertToken({
        userId,
        tokenHash: hashToken(token),
        label,
        mfaVerified: options.mfaVerified ?? false,
        expiresAt: new Date(now().getTime() + EDITOR_TOKEN_TTL_MS),
      });
      return { token, id };
    },

    /** The token's user, or null for an unknown, revoked or expired token. */
    async authenticateEditorToken(raw: string): Promise<{
      userId: string;
      tokenId: string;
      mfaVerified: boolean;
      expiresAt: Date;
    } | null> {
      if (!raw.startsWith(EDITOR_TOKEN_PREFIX)) return null;
      const found = await store.findLiveToken(hashToken(raw), now());
      if (!found) return null;
      const at = now();
      if (
        !found.lastUsedAt ||
        at.getTime() - found.lastUsedAt.getTime() >= EDITOR_TOKEN_TOUCH_EVERY_MS
      ) {
        // Not awaited: a request never waits for this write, or fails with it.
        void store.touchToken(found.id, at).catch((error: unknown) => {
          // eslint-disable-next-line no-console
          console.warn("Editor token's last-used time was not saved:", error);
        });
      }
      return {
        userId: found.userId,
        tokenId: found.id,
        mfaVerified: found.mfaVerified,
        expiresAt: found.expiresAt,
      };
    },

    /** A token that is still live, by id. */
    findLiveTokenById(id: string) {
      return store.findLiveTokenById(id, now());
    },

    async revokeEditorToken(userId: string, id: string): Promise<void> {
      await store.revokeToken(userId, id, now());
    },

    /** A token has one embedded page's login at a time: ends the earlier. */
    async endEmbedSessions(userId: string, tokenId: string): Promise<void> {
      await store.revokeEmbedSessions(userId, tokenId, now());
    },

    /** The website's code for the editor, to be swapped for a token. */
    createHandoffCode(userId: string, mfaVerified: boolean): Promise<string> {
      return createCode({
        userId,
        purpose: "handoff",
        mfaVerified,
        tokenId: null,
      });
    },

    /** An editor token's code for signing in a page shown inside the editor. */
    createEmbedCode(userId: string, tokenId: string): Promise<string> {
      return createCode({
        userId,
        purpose: "embed",
        mfaVerified: false,
        tokenId,
      });
    },

    consumeHandoffCode(raw: string) {
      return store.consumeCode(hashToken(raw), "handoff", now());
    },

    consumeEmbedCode(raw: string) {
      return store.consumeCode(hashToken(raw), "embed", now());
    },
  };
}

export type EditorTokenService = ReturnType<typeof createEditorTokenService>;
