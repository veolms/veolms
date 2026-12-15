import crypto from "node:crypto";

import type { Executor } from "../shared/repository.types.ts";
import { hashToken } from "../shared/auth.utils.ts";
import {
  consumeEmbedCodeRow,
  findLiveEditorToken,
  insertEditorToken,
  insertEmbedCode,
  revokeEditorTokenRow,
  touchEditorToken,
} from "./editor-token.repository.ts";

export const EDITOR_TOKEN_PREFIX = "veo_ed_";
export const EDITOR_EMBED_CODE_TTL_MS = 60_000;

const randomBase64Url = () => crypto.randomBytes(32).toString("base64url");

/** What the service needs from storage; tests swap in a fake. */
export interface EditorTokenStore {
  insertToken(input: {
    userId: string;
    tokenHash: string;
    label: string;
  }): Promise<{ id: string }>;
  findLiveToken(
    tokenHash: string,
  ): Promise<{ id: string; userId: string } | null>;
  touchToken(id: string, at: Date): Promise<void>;
  revokeToken(userId: string, id: string, at: Date): Promise<void>;
  insertCode(input: {
    codeHash: string;
    userId: string;
    expiresAt: Date;
  }): Promise<void>;
  consumeCode(codeHash: string, now: Date): Promise<string | null>;
}

export function databaseEditorTokenStore(database: Executor): EditorTokenStore {
  return {
    insertToken: (input) => insertEditorToken(database, input),
    findLiveToken: (hash) => findLiveEditorToken(database, hash),
    touchToken: (id, at) => touchEditorToken(database, id, at),
    revokeToken: (userId, id, at) =>
      revokeEditorTokenRow(database, userId, id, at),
    insertCode: (input) => insertEmbedCode(database, input),
    consumeCode: (hash, now) => consumeEmbedCodeRow(database, hash, now),
  };
}

export function createEditorTokenService(
  store: EditorTokenStore,
  now: () => Date = () => new Date(),
) {
  return {
    async createEditorToken(
      userId: string,
      label: string,
    ): Promise<{ token: string; id: string }> {
      const token = `${EDITOR_TOKEN_PREFIX}${randomBase64Url()}`;
      const { id } = await store.insertToken({
        userId,
        tokenHash: hashToken(token),
        label,
      });
      return { token, id };
    },

    async authenticateEditorToken(
      raw: string,
    ): Promise<{ userId: string; tokenId: string } | null> {
      if (!raw.startsWith(EDITOR_TOKEN_PREFIX)) return null;
      const found = await store.findLiveToken(hashToken(raw));
      if (!found) return null;
      await store.touchToken(found.id, now());
      return { userId: found.userId, tokenId: found.id };
    },

    async revokeEditorToken(userId: string, id: string): Promise<void> {
      await store.revokeToken(userId, id, now());
    },

    async createEmbedCode(userId: string): Promise<string> {
      const code = randomBase64Url();
      await store.insertCode({
        codeHash: hashToken(code),
        userId,
        expiresAt: new Date(now().getTime() + EDITOR_EMBED_CODE_TTL_MS),
      });
      return code;
    },

    async consumeEmbedCode(raw: string): Promise<string | null> {
      return store.consumeCode(hashToken(raw), now());
    },
  };
}

export type EditorTokenService = ReturnType<typeof createEditorTokenService>;
