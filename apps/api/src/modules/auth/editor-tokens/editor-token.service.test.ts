import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createEditorTokenService,
  type EditorTokenStore,
} from "./editor-token.service.ts";

/** In-memory stand-in for the two editor tables. */
function fakeStore() {
  const tokens: {
    id: string;
    userId: string;
    tokenHash: string;
    label: string;
    lastUsedAt: Date | null;
    revokedAt: Date | null;
  }[] = [];
  const codes = new Map<
    string,
    { userId: string; expiresAt: Date; usedAt: Date | null }
  >();
  const store: EditorTokenStore = {
    async insertToken(input) {
      const id = `tok-${tokens.length + 1}`;
      tokens.push({ id, ...input, lastUsedAt: null, revokedAt: null });
      return { id };
    },
    async findLiveToken(tokenHash) {
      const row = tokens.find((t) => t.tokenHash === tokenHash && !t.revokedAt);
      return row ? { id: row.id, userId: row.userId } : null;
    },
    async touchToken(id, at) {
      tokens.find((t) => t.id === id)!.lastUsedAt = at;
    },
    async revokeToken(userId, id, at) {
      const row = tokens.find((t) => t.id === id && t.userId === userId);
      if (row && !row.revokedAt) row.revokedAt = at;
    },
    async insertCode({ codeHash, userId, expiresAt }) {
      codes.set(codeHash, { userId, expiresAt, usedAt: null });
    },
    async consumeCode(codeHash, now) {
      const row = codes.get(codeHash);
      if (!row || row.usedAt || row.expiresAt <= now) return null;
      row.usedAt = now;
      return row.userId;
    },
  };
  return { store, tokens, codes };
}

function setup() {
  const fake = fakeStore();
  const clock = { at: new Date("2026-12-15T10:00:00Z") };
  const service = createEditorTokenService(fake.store, () => clock.at);
  return { ...fake, clock, service };
}

test("authenticates a fresh token", async () => {
  const { service, tokens, clock } = setup();
  const { token, id } = await service.createEditorToken("user-1", "VS Code");
  assert.match(token, /^veo_ed_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(await service.authenticateEditorToken(token), {
    userId: "user-1",
    tokenId: id,
  });
  assert.equal(tokens[0]!.lastUsedAt, clock.at);
  assert.equal(await service.authenticateEditorToken("veo_ed_nope"), null);
  assert.equal(await service.authenticateEditorToken("other"), null);
});

test("rejects revoked token", async () => {
  const { service } = setup();
  const { token, id } = await service.createEditorToken("user-1", "VS Code");
  await service.revokeEditorToken("user-2", id);
  assert.ok(
    await service.authenticateEditorToken(token),
    "other user cannot revoke",
  );
  await service.revokeEditorToken("user-1", id);
  assert.equal(await service.authenticateEditorToken(token), null);
});

test("stores only the hash", async () => {
  const { service, tokens } = setup();
  const { token } = await service.createEditorToken("user-1", "VS Code");
  assert.notEqual(tokens[0]!.tokenHash, token);
  assert.match(tokens[0]!.tokenHash, /^[0-9a-f]{64}$/);
  assert.ok(!tokens[0]!.tokenHash.includes(token));
});

test("embed code works once", async () => {
  const { service, codes } = setup();
  const code = await service.createEmbedCode("user-1");
  assert.ok(!codes.has(code), "raw code is not stored");
  assert.equal(await service.consumeEmbedCode(code), "user-1");
  assert.equal(await service.consumeEmbedCode(code), null);
  assert.equal(await service.consumeEmbedCode("unknown"), null);
});

test("embed code expires after 60 s", async () => {
  const { service, clock } = setup();
  const code = await service.createEmbedCode("user-1");
  clock.at = new Date(clock.at.getTime() + 60_000);
  assert.equal(await service.consumeEmbedCode(code), null);

  clock.at = new Date("2026-12-15T11:00:00Z");
  const fresh = await service.createEmbedCode("user-1");
  clock.at = new Date(clock.at.getTime() + 59_000);
  assert.equal(await service.consumeEmbedCode(fresh), "user-1");
});
