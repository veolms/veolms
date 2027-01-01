import assert from "node:assert/strict";
import { test } from "node:test";

import {
  EDITOR_TOKEN_TTL_MS,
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
    mfaVerified: boolean;
    expiresAt: Date;
    lastUsedAt: Date | null;
    revokedAt: Date | null;
  }[] = [];
  const codes = new Map<
    string,
    {
      userId: string;
      purpose: "handoff" | "embed";
      mfaVerified: boolean;
      tokenId: string | null;
      expiresAt: Date;
      usedAt: Date | null;
    }
  >();
  const live = (t: (typeof tokens)[number], now: Date) =>
    !t.revokedAt && t.expiresAt > now
      ? {
          id: t.id,
          userId: t.userId,
          mfaVerified: t.mfaVerified,
          expiresAt: t.expiresAt,
          lastUsedAt: t.lastUsedAt,
        }
      : null;
  const store: EditorTokenStore = {
    async insertToken(input) {
      const id = `tok-${tokens.length + 1}`;
      tokens.push({ id, ...input, lastUsedAt: null, revokedAt: null });
      return { id };
    },
    async findLiveToken(tokenHash, now) {
      const row = tokens.find((t) => t.tokenHash === tokenHash);
      return row ? live(row, now) : null;
    },
    async findLiveTokenById(id, now) {
      const row = tokens.find((t) => t.id === id);
      return row ? live(row, now) : null;
    },
    async revokeEmbedSessions() {},
    async touchToken(id, at) {
      tokens.find((t) => t.id === id)!.lastUsedAt = at;
    },
    async revokeToken(userId, id, at) {
      const row = tokens.find((t) => t.id === id && t.userId === userId);
      if (row && !row.revokedAt) row.revokedAt = at;
    },
    async insertCode({ codeHash, ...rest }) {
      codes.set(codeHash, { ...rest, usedAt: null });
    },
    async consumeCode(codeHash, purpose, now) {
      const row = codes.get(codeHash);
      if (!row || row.purpose !== purpose) return null;
      if (row.usedAt || row.expiresAt <= now) return null;
      row.usedAt = now;
      return {
        userId: row.userId,
        mfaVerified: row.mfaVerified,
        tokenId: row.tokenId,
      };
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

void test("authenticates a fresh token", async () => {
  const { service, tokens, clock } = setup();
  const { token, id } = await service.createEditorToken("user-1", "VS Code");
  assert.match(token, /^veo_ed_[A-Za-z0-9_-]{43}$/);
  const found = await service.authenticateEditorToken(token);
  assert.equal(found?.userId, "user-1");
  assert.equal(found?.tokenId, id);
  assert.equal(found?.mfaVerified, false);
  assert.equal(tokens[0]!.lastUsedAt, clock.at);
  assert.equal(await service.authenticateEditorToken("veo_ed_nope"), null);
  assert.equal(await service.authenticateEditorToken("other"), null);
});

void test("remembers whether the login that made the token passed a second factor", async () => {
  const { service } = setup();
  const { token } = await service.createEditorToken("user-1", "VS Code", {
    mfaVerified: true,
  });
  assert.equal(
    (await service.authenticateEditorToken(token))?.mfaVerified,
    true,
  );
});

void test("rejects revoked token", async () => {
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

void test("a token stops working 90 days after it was made", async () => {
  const { service, clock } = setup();
  const { token } = await service.createEditorToken("user-1", "VS Code");
  assert.equal(EDITOR_TOKEN_TTL_MS, 90 * 24 * 60 * 60 * 1000);
  const start = clock.at;
  clock.at = new Date(start.getTime() + EDITOR_TOKEN_TTL_MS - 1_000);
  assert.ok(await service.authenticateEditorToken(token));
  clock.at = new Date(start.getTime() + EDITOR_TOKEN_TTL_MS);
  assert.equal(await service.authenticateEditorToken(token), null);
});

void test("stores only the hash", async () => {
  const { service, tokens } = setup();
  const { token } = await service.createEditorToken("user-1", "VS Code");
  assert.notEqual(tokens[0]!.tokenHash, token);
  assert.match(tokens[0]!.tokenHash, /^[0-9a-f]{64}$/);
  assert.ok(!tokens[0]!.tokenHash.includes(token));
});

void test("a code works once, and only for its own purpose", async () => {
  const { service, codes } = setup();
  const handoff = await service.createHandoffCode("user-1", true);
  assert.ok(!codes.has(handoff), "raw code is not stored");
  assert.equal(
    await service.consumeEmbedCode(handoff),
    null,
    "a handoff code is not an embed code",
  );
  assert.deepEqual(await service.consumeHandoffCode(handoff), {
    userId: "user-1",
    mfaVerified: true,
    tokenId: null,
  });
  assert.equal(await service.consumeHandoffCode(handoff), null);

  const embed = await service.createEmbedCode("user-1", "tok-1");
  assert.equal(
    await service.consumeHandoffCode(embed),
    null,
    "an embed code is not a handoff code",
  );
  assert.equal((await service.consumeEmbedCode(embed))?.tokenId, "tok-1");
  assert.equal(await service.consumeEmbedCode(embed), null);
  assert.equal(await service.consumeHandoffCode("unknown"), null);
});

void test("a code expires after 60 s", async () => {
  const { service, clock } = setup();
  const code = await service.createHandoffCode("user-1", false);
  clock.at = new Date(clock.at.getTime() + 60_000);
  assert.equal(await service.consumeHandoffCode(code), null);

  clock.at = new Date("2026-12-15T11:00:00Z");
  const fresh = await service.createHandoffCode("user-1", false);
  clock.at = new Date(clock.at.getTime() + 59_000);
  assert.equal((await service.consumeHandoffCode(fresh))?.userId, "user-1");
});

void test("writes when a token was used at most every 15 minutes", async () => {
  const { service, tokens, clock } = setup();
  const { token } = await service.createEditorToken("user-1", "VS Code");
  const first = clock.at;
  const useAfter = async (minutes: number) => {
    clock.at = new Date(first.getTime() + minutes * 60_000);
    assert.ok(await service.authenticateEditorToken(token));
    return tokens[0]!.lastUsedAt;
  };
  assert.deepEqual(await useAfter(0), first);
  assert.deepEqual(await useAfter(14), first);
  assert.deepEqual(await useAfter(15), clock.at);
});

void test("a request neither waits for that write nor fails with it", async (t) => {
  const { store, service } = setup();
  const { token } = await service.createEditorToken("user-1", "VS Code");
  const warn = t.mock.method(console, "warn", () => {});
  let fail!: (error: Error) => void;
  store.touchToken = () =>
    new Promise<void>((_resolve, reject) => {
      fail = reject;
    });
  assert.equal(
    (await service.authenticateEditorToken(token))?.userId,
    "user-1",
  );
  fail(new Error("database away"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(warn.mock.callCount(), 1);
});
