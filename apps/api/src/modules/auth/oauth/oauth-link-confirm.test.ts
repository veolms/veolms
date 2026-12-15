import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, test } from "node:test";

import { setPersonBlockProvider } from "@veolms/config";
import type { Database, DatabaseExecutor } from "@veolms/database";
import {
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
} from "kysely";

import { AppError } from "../../../lib/errors.ts";
import type { AuthService } from "../authentication/authentication.service.ts";
import type { OtpService } from "../otp/otp.service.ts";
import type { SessionService } from "../session/session.service.ts";
import type { SessionUser } from "../shared/auth.types.ts";
import { createOauthLinkConfirm } from "./oauth-link-confirm.ts";

after(() => setPersonBlockProvider(null));

const CHALLENGE_ID = "6f1f7c1e-1d0b-4a43-9a43-2b1f0f6f9a11";
const RIGHT_CODE = "246810";
const request = { ip: "203.0.113.9", userAgent: "test-browser" };

interface ChallengeRow {
  id: string;
  user_id: string;
  provider: string;
  provider_user_id: string;
  provider_email: string;
  expires_at: Date;
  consumed_at: Date | null;
}

interface RecordedQuery {
  sql: string;
  parameters: readonly unknown[];
}

function makeUser(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: "usr_staff_made",
    email: "ada.lovelace@example.com",
    username: "ada",
    display_name: "Ada",
    avatar_data_url: null,
    bio: null,
    email_public: false,
    mobile_public: false,
    linkedin_url: null,
    linkedin_public: false,
    github_url: null,
    github_public: false,
    website_url: null,
    website_public: false,
    email_verified_at: null,
    phone_no: null,
    phone_verified_at: null,
    is_deleted: false,
    blocked_at: null,
    mfa_mandatory: false,
    ...overrides,
  };
}

/**
 * A database that knows one challenge and one account. What a transaction
 * wrote takes effect only when it commits.
 */
function createFakeDatabase(challenge: ChallengeRow, account: SessionUser) {
  const queries: RecordedQuery[] = [];
  const transactions: ("commit" | "rollback")[] = [];

  const isOpen = () =>
    challenge.consumed_at === null &&
    challenge.expires_at.getTime() > Date.now();

  class FakeConnection implements DatabaseConnection {
    pending: RecordedQuery[] | null = null;

    async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
      (this.pending ?? queries).push({
        sql: compiled.sql,
        parameters: compiled.parameters,
      });
      if (this.pending === null) apply(compiled.sql);
      const sql = compiled.sql;
      if (
        sql.startsWith("select") &&
        sql.includes('from "oauth_link_challenges"')
      ) {
        return { rows: isOpen() ? [{ ...challenge } as R] : [] };
      }
      if (sql.startsWith("select") && sql.includes('from "users"')) {
        return { rows: [{ ...account } as R] };
      }
      return { rows: [] };
    }

    async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {}
  }

  function apply(sql: string) {
    if (sql.startsWith('update "oauth_link_challenges"')) {
      challenge.consumed_at = new Date();
    }
    if (sql.startsWith('update "users"')) {
      account.email_verified_at ??= new Date();
    }
  }

  class FakeDriver implements Driver {
    async init() {}
    async releaseConnection() {}
    async destroy() {}

    async acquireConnection(): Promise<DatabaseConnection> {
      return new FakeConnection();
    }
    async beginTransaction(connection: DatabaseConnection) {
      (connection as FakeConnection).pending = [];
    }
    async commitTransaction(connection: DatabaseConnection) {
      const fake = connection as FakeConnection;
      for (const query of fake.pending ?? []) {
        queries.push(query);
        apply(query.sql);
      }
      fake.pending = null;
      transactions.push("commit");
    }
    async rollbackTransaction(connection: DatabaseConnection) {
      (connection as FakeConnection).pending = null;
      transactions.push("rollback");
    }
  }

  const database = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new FakeDriver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return { database, queries, transactions };
}

/** The audit entries that were committed, as event and method. */
function auditEvents(queries: readonly RecordedQuery[]) {
  return queries
    .filter((query) => query.sql.startsWith('insert into "auth_audit_events"'))
    .map((query) => {
      const columns = [
        ...(query.sql.match(/\(([^)]*)\) values/u)?.[1] ?? "").matchAll(
          /"([^"]+)"/gu,
        ),
      ].map((match) => match[1]!);
      const row = Object.fromEntries(
        columns.map((column, index) => [column, query.parameters[index]]),
      );
      return { event: row.event, method: row.method, reason: row.reason };
    });
}

function setup(
  options: {
    challenge?: Partial<ChallengeRow>;
    account?: Partial<SessionUser>;
    linkResult?: "linked" | "already_same_user" | "conflict";
    unavailable?: boolean;
  } = {},
) {
  setPersonBlockProvider(null);
  const account = makeUser(options.account);
  const challenge: ChallengeRow = {
    id: CHALLENGE_ID,
    user_id: account.id,
    provider: "google",
    provider_user_id: "google_sub_1",
    provider_email: "ada.lovelace@example.com",
    expires_at: new Date(Date.now() + 10 * 60 * 1_000),
    consumed_at: null,
    ...options.challenge,
  };
  const fake = createFakeDatabase(challenge, account);

  const otpChecks: unknown[][] = [];
  const otpSpends: { executor: DatabaseExecutor; args: unknown[] }[] = [];
  const otpService = {
    assertOtpMatches: async (...args: unknown[]) => {
      otpChecks.push(args);
      if (args[3] !== RIGHT_CODE) {
        throw new AppError(
          400,
          "INVALID_CODE",
          "Verification code is invalid.",
        );
      }
    },
    consumeOtpWithin: async (
      executor: DatabaseExecutor,
      ...args: unknown[]
    ) => {
      otpSpends.push({ executor, args });
    },
  } as unknown as Pick<OtpService, "assertOtpMatches" | "consumeOtpWithin">;

  const links: { input: unknown; executor: DatabaseExecutor }[] = [];
  const authService = {
    linkOauthAccount: async (input: unknown, executor: DatabaseExecutor) => {
      links.push({ input, executor });
      const result = options.linkResult ?? "linked";
      if (result === "linked") {
        await executor
          .insertInto("oauth_accounts")
          .values({
            id: crypto.randomUUID(),
            user_id: account.id,
            provider: "google",
            provider_user_id: "google_sub_1",
          })
          .execute();
      }
      return result;
    },
    requireUser: async () => ({ ...account }),
  } as unknown as Pick<AuthService, "linkOauthAccount" | "requireUser">;

  const sessions: { user: SessionUser; options: unknown }[] = [];
  const sessionService = {
    establishSession: async (
      user: SessionUser,
      _request: unknown,
      _prerequisites: unknown,
      sessionOptions: unknown,
    ) => {
      sessions.push({ user, options: sessionOptions });
      return { token: "session-token", roles: ["student"], mfa: false };
    },
  } as unknown as Pick<SessionService, "establishSession">;

  const { confirmOauthLink } = createOauthLinkConfirm({
    database: fake.database,
    authService,
    otpService,
    sessionService,
    assertProviderAvailable: async () => {
      if (options.unavailable) {
        throw new AppError(403, "GOOGLE_SIGN_IN_UNAVAILABLE", "Unavailable.");
      }
    },
  });

  return {
    confirmOauthLink,
    ...fake,
    challenge,
    account,
    otpChecks,
    otpSpends,
    links,
    sessions,
  };
}

function rejectsWith(statusCode: number, code: string) {
  return (error: unknown) => {
    assert.ok(error instanceof AppError, String(error));
    assert.equal(error.statusCode, statusCode);
    assert.equal(error.code, code);
    return true;
  };
}

await test("the right code links Google, proves the email and signs in, in one transaction", async () => {
  const context = setup();

  const result = await context.confirmOauthLink(
    { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
    request,
  );

  assert.equal(result.user.id, context.account.id);
  assert.deepEqual(result.user.roles, ["student"]);
  assert.equal(result.session.token, "session-token");
  // The code is the one emailed to the account, for linking only.
  assert.deepEqual(context.otpChecks, [
    ["ada.lovelace@example.com", "email", "oauth_link", RIGHT_CODE],
  ]);
  assert.deepEqual(context.transactions, ["commit"]);

  // Spent, linked, proven, consumed and recorded inside that transaction.
  assert.equal(context.otpSpends.length, 1);
  assert.equal(context.otpSpends[0]!.executor.isTransaction, true);
  assert.deepEqual(context.otpSpends[0]!.args, [
    "ada.lovelace@example.com",
    "email",
    "oauth_link",
    RIGHT_CODE,
  ]);
  assert.equal(context.links.length, 1);
  assert.equal(context.links[0]!.executor.isTransaction, true);
  assert.deepEqual(context.links[0]!.input, {
    userId: context.account.id,
    provider: "google",
    providerUserId: "google_sub_1",
    providerEmail: "ada.lovelace@example.com",
  });
  const lockedChallenge = context.queries.find(
    (query) =>
      query.sql.startsWith("select") &&
      query.sql.includes('from "oauth_link_challenges"') &&
      query.sql.endsWith("for update"),
  );
  assert.ok(lockedChallenge, "the challenge is locked while it is confirmed");
  assert.ok(context.account.email_verified_at, "the email is now proven");
  assert.ok(context.challenge.consumed_at, "the challenge is used up");
  assert.deepEqual(auditEvents(context.queries), [
    { event: "link.created", method: "challenge", reason: null },
  ]);

  assert.equal(context.sessions.length, 1);
  assert.deepEqual(context.sessions[0]!.options, { authMethod: "google" });
});

await test("a wrong code is refused and recorded; the challenge stays open", async () => {
  const context = setup();

  await assert.rejects(
    context.confirmOauthLink(
      { challengeId: CHALLENGE_ID, code: "000000" },
      request,
    ),
    rejectsWith(400, "INVALID_CODE"),
  );

  assert.deepEqual(auditEvents(context.queries), [
    {
      event: "link.challenge_failed",
      method: "google",
      reason: "INVALID_CODE",
    },
  ]);
  assert.equal(context.challenge.consumed_at, null);
  assert.equal(context.account.email_verified_at, null);
  assert.equal(context.links.length, 0);
  assert.equal(context.otpSpends.length, 0);
  assert.equal(context.sessions.length, 0);

  // The right code still works afterwards.
  const result = await context.confirmOauthLink(
    { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
    request,
  );
  assert.equal(result.user.id, context.account.id);
});

await test("an expired, used or unknown challenge is refused before the code is looked at", async () => {
  for (const challenge of [
    { expires_at: new Date(Date.now() - 1_000) },
    { consumed_at: new Date() },
  ]) {
    const context = setup({ challenge });
    await assert.rejects(
      context.confirmOauthLink(
        { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
        request,
      ),
      rejectsWith(400, "LINK_CHALLENGE_EXPIRED"),
    );
    assert.equal(context.otpChecks.length, 0);
    assert.equal(context.sessions.length, 0);
    assert.equal(context.links.length, 0);
  }
});

await test("a challenge confirms once: the same code again finds it used", async () => {
  const context = setup();
  await context.confirmOauthLink(
    { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
    request,
  );

  await assert.rejects(
    context.confirmOauthLink(
      { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
      request,
    ),
    rejectsWith(400, "LINK_CHALLENGE_EXPIRED"),
  );
  assert.equal(context.sessions.length, 1);
});

await test("an account whose email changed since the code was sent cannot be confirmed", async () => {
  const context = setup({ account: { email: "someone.else@example.com" } });

  await assert.rejects(
    context.confirmOauthLink(
      { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
      request,
    ),
    rejectsWith(400, "LINK_CHALLENGE_EXPIRED"),
  );
  assert.equal(context.otpChecks.length, 0);
  assert.equal(context.sessions.length, 0);
});

await test("a Google account linked elsewhere meanwhile is a mismatch, and nothing is kept", async () => {
  const context = setup({ linkResult: "conflict" });

  await assert.rejects(
    context.confirmOauthLink(
      { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
      request,
    ),
    rejectsWith(409, "GOOGLE_ACCOUNT_MISMATCH"),
  );
  assert.deepEqual(context.transactions, ["rollback"]);
  assert.equal(context.account.email_verified_at, null);
  assert.equal(context.challenge.consumed_at, null);
  assert.deepEqual(auditEvents(context.queries), [
    {
      event: "link.rejected",
      method: "google",
      reason: "GOOGLE_ACCOUNT_MISMATCH",
    },
  ]);
  assert.equal(context.sessions.length, 0);
});

await test("a deactivated or blocked account is refused before the code is looked at", async () => {
  const deactivated = setup({ account: { is_deleted: true } });
  await assert.rejects(
    deactivated.confirmOauthLink(
      { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
      request,
    ),
    rejectsWith(403, "ACCOUNT_DEACTIVATED"),
  );
  assert.equal(deactivated.otpChecks.length, 0);

  const blocked = setup({ account: { blocked_at: new Date() } });
  await assert.rejects(
    blocked.confirmOauthLink(
      { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
      request,
    ),
    rejectsWith(403, "ACCOUNT_BLOCKED"),
  );

  const blockedEverywhere = setup();
  setPersonBlockProvider(({ email }) => email === "ada.lovelace@example.com");
  await assert.rejects(
    blockedEverywhere.confirmOauthLink(
      { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
      request,
    ),
    rejectsWith(403, "ACCOUNT_BLOCKED"),
  );
  setPersonBlockProvider(null);

  for (const context of [deactivated, blocked, blockedEverywhere]) {
    assert.equal(context.links.length, 0);
    assert.equal(context.sessions.length, 0);
    assert.equal(context.challenge.consumed_at, null);
  }
});

await test("a held link is not confirmed while its provider is unavailable", async () => {
  const context = setup({ unavailable: true });

  await assert.rejects(
    context.confirmOauthLink(
      { challengeId: CHALLENGE_ID, code: RIGHT_CODE },
      request,
    ),
    rejectsWith(403, "GOOGLE_SIGN_IN_UNAVAILABLE"),
  );
  assert.equal(context.otpChecks.length, 0);
  assert.equal(context.sessions.length, 0);
});
