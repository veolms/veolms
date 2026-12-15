import assert from "node:assert/strict";
import { after, test } from "node:test";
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
import crypto from "node:crypto";
import type { Database, DatabaseExecutor } from "@veolms/database";

import { AppError } from "../../../lib/errors.ts";
import {
  setFeatureSwitchProvider,
  setGoogleSignInProvider,
  setPersonBlockProvider,
} from "@veolms/config";
import type { EmailContent } from "@veolms/services";
import { hashToken } from "../shared/auth.utils.ts";
import type { SessionUser } from "../shared/auth.types.ts";
import { removeConnectedAccount } from "./connected-accounts.ts";
import { createOauthService } from "./oauth.service.ts";
import type { AuthService } from "../authentication/authentication.service.ts";
import type { SessionService } from "../session/session.service.ts";
import type { OauthProfile } from "./oauth.provider.ts";

interface NonceRow {
  token_hash: string;
  expires_at: Date;
  used_at: Date | null;
}

after(() => {
  setFeatureSwitchProvider(null);
  setGoogleSignInProvider(null);
  setPersonBlockProvider(null);
});

interface RecordedQuery {
  sql: string;
  parameters: readonly unknown[];
}

/** The rows a recorded `insert into "<table>"` wrote, column by column. */
function insertedRows(
  queries: readonly RecordedQuery[],
  table: string,
): Record<string, unknown>[] {
  return queries
    .filter((query) => query.sql.startsWith(`insert into "${table}"`))
    .map((query) => {
      const columns = [
        ...(query.sql.match(/\(([^)]*)\) values/u)?.[1] ?? "").matchAll(
          /"([^"]+)"/gu,
        ),
      ].map((match) => match[1]!);
      return Object.fromEntries(
        columns.map((column, index) => [column, query.parameters[index]]),
      );
    });
}

function createFakeNonceDatabase() {
  const nonces: NonceRow[] = [];
  /** Queries that took effect: outside a transaction, or in a committed one. */
  const queries: RecordedQuery[] = [];
  /** Transactions as they ended, in order. */
  const transactions: ("commit" | "rollback")[] = [];
  /** Tables whose next insert fails, as a database error would. */
  const failInsertInto = new Set<string>();
  /** The linked provider accounts the fake answers reads and deletes for. */
  const accounts: {
    id: string;
    user_id: string;
    provider: string;
    provider_email: string | null;
    created_at: Date;
  }[] = [];

  class FakeConnection implements DatabaseConnection {
    /** The queries of an open transaction, kept until it ends. */
    pending: RecordedQuery[] | null = null;

    async executeQuery<R>(
      compiledQuery: CompiledQuery,
    ): Promise<QueryResult<R>> {
      for (const table of failInsertInto) {
        if (compiledQuery.sql.startsWith(`insert into "${table}"`)) {
          failInsertInto.delete(table);
          throw new Error(`insert into ${table} failed`);
        }
      }
      (this.pending ?? queries).push({
        sql: compiledQuery.sql,
        parameters: compiledQuery.parameters,
      });
      const sqlLower = compiledQuery.sql.toLowerCase();

      // 1. Housekeeping: DELETE FROM oauth_nonces WHERE expires_at < now()
      if (
        sqlLower.startsWith('delete from "oauth_nonces"') ||
        sqlLower.startsWith("delete from oauth_nonces")
      ) {
        const now = new Date();
        for (let i = nonces.length - 1; i >= 0; i--) {
          const item = nonces[i];
          if (item && item.expires_at.getTime() < now.getTime()) {
            nonces.splice(i, 1);
          }
        }
        return { rows: [] };
      }

      // 2. Insert: INSERT INTO oauth_nonces (token_hash, expires_at, used_at) VALUES ($1, $2, $3)
      if (
        sqlLower.startsWith('insert into "oauth_nonces"') ||
        sqlLower.startsWith("insert into oauth_nonces")
      ) {
        const [tokenHash, expiresAt, usedAt] = compiledQuery.parameters as [
          string,
          Date,
          Date | null,
        ];
        nonces.push({
          token_hash: tokenHash,
          expires_at: new Date(expiresAt),
          used_at: usedAt ? new Date(usedAt) : null,
        });
        return { rows: [] };
      }

      // 3. Update / Consume: UPDATE oauth_nonces SET used_at = $1 WHERE token_hash = $2 AND used_at IS NULL AND expires_at > $3 RETURNING token_hash
      if (
        sqlLower.startsWith('update "oauth_nonces"') ||
        sqlLower.startsWith("update oauth_nonces")
      ) {
        const [usedAt, tokenHash, nowParam] = compiledQuery.parameters as [
          Date,
          string,
          Date,
        ];
        const now = new Date(nowParam || usedAt);

        const target = nonces.find(
          (n) =>
            n.token_hash === tokenHash &&
            n.used_at === null &&
            n.expires_at.getTime() > now.getTime(),
        );

        if (!target) {
          return { rows: [] };
        }

        target.used_at = new Date(usedAt);
        return { rows: [{ token_hash: target.token_hash } as unknown as R] };
      }

      // 4. The user's linked accounts, and removing the Google one.
      if (sqlLower.startsWith('select "provider", "provider_email"')) {
        const [userId] = compiledQuery.parameters as [string];
        return {
          rows: accounts.filter((a) => a.user_id === userId) as unknown as R[],
        };
      }
      if (sqlLower.startsWith('delete from "oauth_accounts"')) {
        const [userId, provider] = compiledQuery.parameters as [string, string];
        const at = accounts.findIndex(
          (a) => a.user_id === userId && a.provider === provider,
        );
        if (at < 0) return { rows: [] };
        const [gone] = accounts.splice(at, 1);
        return { rows: [{ id: gone!.id } as unknown as R] };
      }

      return { rows: [] };
    }

    async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
      // not needed for nonces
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
      queries.push(...(fake.pending ?? []));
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

  return { database, nonces, queries, transactions, failInsertInto, accounts };
}

function makeUser(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: "usr_test_123",
    email: "student@example.com",
    username: "student",
    display_name: "Test Student",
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
    email_verified_at: new Date("2026-01-01T00:00:00Z"),
    phone_no: null,
    phone_verified_at: null,
    is_deleted: false,
    blocked_at: null,
    mfa_mandatory: false,
    ...overrides,
  };
}

/** What the accounts look like to the fake auth service. */
interface AccountsState {
  /** The account linked to the Google account signing in. */
  linkedUser?: SessionUser | undefined;
  /** The account with the Google account's email. */
  emailUser?: SessionUser | undefined;
  /** The Google account `emailUser` is linked to already. */
  linkedSub?: string | null;
  linkResult?: "linked" | "already_same_user" | "conflict";
  /**
   * The first account made loses a race: it fails as Postgres's unique
   * violation would, and from then on the accounts look like this.
   */
  createLosesRaceTo?: AccountsState;
}

interface Call {
  name: string;
  args: unknown[];
}

function createFakeAuthService(
  state: AccountsState,
  database: Kysely<Database>,
) {
  const calls: Call[] = [];
  const record = (name: string, args: unknown[]) => calls.push({ name, args });
  const known = () =>
    [state.linkedUser, state.emailUser].filter((user): user is SessionUser =>
      Boolean(user),
    );
  /** A row written through `executor`, so a rollback takes it back. */
  const writeLink = (executor: DatabaseExecutor, userId: string) =>
    executor
      .insertInto("oauth_accounts")
      .values({
        id: crypto.randomUUID(),
        user_id: userId,
        provider: "google",
        provider_user_id: "google_12345",
      })
      .execute();
  const service = {
    findUserByOauthAccountIncludingDeleted: async () => state.linkedUser,
    findVerifiedUserByEmail: async () =>
      state.emailUser?.email_verified_at && !state.emailUser.is_deleted
        ? state.emailUser
        : undefined,
    findUserByIdentifierIncludingDeleted: async () => state.emailUser,
    findOauthSubForUser: async () => state.linkedSub ?? null,
    linkOauthAccount: async (
      input: { userId: string },
      executor: DatabaseExecutor = database,
    ) => {
      record("linkOauthAccount", [input, executor]);
      const result = state.linkResult ?? "linked";
      if (result === "linked") await writeLink(executor, input.userId);
      return result;
    },
    recordOauthSignIn: async (...args: unknown[]) => {
      record("recordOauthSignIn", args);
    },
    generateUniqueUsername: async (base: string) => base,
    createUser: async (
      input: unknown,
      withinTransaction?: (
        transaction: DatabaseExecutor,
        userId: string,
      ) => Promise<void>,
    ) => {
      record("createUser", [input]);
      if (state.createLosesRaceTo) {
        const winner = state.createLosesRaceTo;
        delete state.createLosesRaceTo;
        Object.assign(state, winner);
        throw Object.assign(new Error("duplicate key value"), {
          code: "23505",
        });
      }
      await database.transaction().execute(async (transaction) => {
        await writeLink(transaction, "usr_new");
        await withinTransaction?.(transaction, "usr_new");
      });
      return "usr_new";
    },
    syncProviderAvatar: async (...args: unknown[]) => {
      record("syncProviderAvatar", args);
    },
    requireUser: async (id: string) =>
      known().find((user) => user.id === id) ??
      makeUser({ id, email: "new@example.com" }),
  };
  return { authService: service as unknown as AuthService, calls };
}

function createTestContext(
  fakeDb = createFakeNonceDatabase(),
  options: {
    googleSignInEnabled?: () => Promise<boolean>;
    accounts?: AccountsState;
    failEmail?: boolean;
    /** What sending the link code fails with. */
    failOtp?: Error;
  } = {},
) {
  // The feature switch and the Google client are the site's: fixed here so
  // the fake database is never asked for either.
  setFeatureSwitchProvider(() => true);
  setGoogleSignInProvider(() => ({
    clientId: "client.apps.googleusercontent.com",
  }));
  const { authService, calls } = createFakeAuthService(
    options.accounts ?? { linkedUser: makeUser() },
    fakeDb.database,
  );

  const sessions: { user: SessionUser; options: unknown }[] = [];
  const sessionService = {
    establishSession: async (
      user: SessionUser,
      _request: unknown,
      _prerequisites: unknown,
      sessionOptions: unknown,
    ) => {
      sessions.push({ user, options: sessionOptions });
      return { token: "mock-session-token", roles: ["student"], mfa: false };
    },
  } as unknown as SessionService;

  const otpSends: { email: string; requester: unknown }[] = [];
  const otpService = {
    sendOauthLinkOtp: async (email: string, requester: unknown) => {
      if (options.failOtp) throw options.failOtp;
      otpSends.push({ email, requester });
    },
    // Confirming a held link has its own tests (oauth-link-confirm.test.ts).
    assertOtpMatches: async () => {},
    consumeOtpWithin: async () => {},
  };

  const emails: { to: string; content: EmailContent }[] = [];
  const email = {
    send: async (to: string, content: EmailContent) => {
      // Transports often name the recipient in their error.
      if (options.failEmail) {
        throw Object.assign(new Error(`Could not deliver to ${to}`), {
          code: "EENVELOPE",
        });
      }
      emails.push({ to, content });
      return { status: "logged" as const };
    },
  };

  const oauthService = createOauthService({
    database: fakeDb.database,
    authService,
    sessionService,
    otpService,
    email,
    getAcademyBrand: async () => ({ name: "Test Academy", logoUrl: null }),
    googleSignInEnabled: options.googleSignInEnabled ?? (async () => true),
  });

  return {
    oauthService,
    nonces: fakeDb.nonces,
    queries: fakeDb.queries,
    transactions: fakeDb.transactions,
    failInsertInto: fakeDb.failInsertInto,
    accounts: fakeDb.accounts,
    database: fakeDb.database,
    calls,
    sessions,
    otpSends,
    emails,
  };
}

const googleProfile: OauthProfile = {
  email: "student@example.com",
  name: "Test Student",
  username: "student",
  providerUserId: "google_12345",
};
const signInRequest = { ip: "203.0.113.7", userAgent: "test-browser" };

function rejectsWith(statusCode: number, code: string) {
  return (err: unknown) => {
    assert.ok(err instanceof AppError);
    assert.equal(err.statusCode, statusCode);
    assert.equal(err.code, code);
    return true;
  };
}

await test("Test 1 (Happy path): Calling loginWithGoogleCredential with valid token containing valid, unused nonce succeeds and records used_at", async () => {
  const { oauthService, nonces, sessions } = createTestContext();

  const { nonce } = await oauthService.createGoogleOneTapNonce();
  assert.equal(typeof nonce, "string");
  assert.ok(nonce.length >= 16);

  const tokenHash = hashToken(nonce);
  const storedNonce = nonces.find((n) => n.token_hash === tokenHash);
  assert.ok(storedNonce, "Nonce must be recorded in database");
  assert.equal(storedNonce.used_at, null);

  const mockVerify = async (_credential: string): Promise<OauthProfile> => ({
    email: "student@example.com",
    name: "Test Student",
    username: "student",
    providerUserId: "google_12345",
    nonce,
  });

  const result = await oauthService.loginWithGoogleCredential(
    "valid_google_credential",
    { ip: "127.0.0.1", userAgent: "test-browser" },
    mockVerify,
  );

  assert.ok("session" in result);
  assert.equal(result.session.token, "mock-session-token");
  // The session says it was started with One Tap.
  assert.deepEqual(sessions[0]?.options, { authMethod: "google_one_tap" });
  const consumedNonce = nonces.find((n) => n.token_hash === tokenHash);
  assert.ok(consumedNonce?.used_at, "used_at timestamp must be set");
});

await test("Test 2 (Missing nonce): Token without a nonce claim throws 401 ONE_TAP_NONCE_INVALID", async () => {
  const { oauthService } = createTestContext();

  const mockVerify = async (_credential: string): Promise<OauthProfile> => ({
    email: "student@example.com",
    name: "Test Student",
    username: "student",
    providerUserId: "google_12345",
    // nonce omitted
  });

  await assert.rejects(
    async () => {
      await oauthService.loginWithGoogleCredential(
        "token_missing_nonce",
        { ip: "127.0.0.1", userAgent: "test-browser" },
        mockVerify,
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 401);
      assert.equal(err.code, "ONE_TAP_NONCE_INVALID");
      return true;
    },
  );
});

await test("Test 3 (Replayed nonce): Submitting the exact same credential twice succeeds on 1st and fails with 401 on 2nd", async () => {
  const { oauthService } = createTestContext();

  const { nonce } = await oauthService.createGoogleOneTapNonce();

  const mockVerify = async (_credential: string): Promise<OauthProfile> => ({
    email: "student@example.com",
    name: "Test Student",
    username: "student",
    providerUserId: "google_12345",
    nonce,
  });

  // First attempt succeeds
  const firstResult = await oauthService.loginWithGoogleCredential(
    "replay_test_credential",
    { ip: "127.0.0.1", userAgent: "legitimate-browser" },
    mockVerify,
  );
  assert.ok("session" in firstResult);
  assert.equal(firstResult.session.token, "mock-session-token");

  // Second attempt (replay) must be rejected with 401 ONE_TAP_NONCE_INVALID
  await assert.rejects(
    async () => {
      await oauthService.loginWithGoogleCredential(
        "replay_test_credential",
        { ip: "10.0.0.99", userAgent: "attacker-browser" },
        mockVerify,
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 401);
      assert.equal(err.code, "ONE_TAP_NONCE_INVALID");
      return true;
    },
  );
});

await test("Test 4 (Expired nonce): A nonce past its expires_at is rejected with 401", async () => {
  const { oauthService, nonces } = createTestContext();

  const { nonce } = await oauthService.createGoogleOneTapNonce();
  const tokenHash = hashToken(nonce);
  const stored = nonces.find((n) => n.token_hash === tokenHash)!;

  // Artificially expire the nonce
  stored.expires_at = new Date(Date.now() - 1000);

  const mockVerify = async (_credential: string): Promise<OauthProfile> => ({
    email: "student@example.com",
    name: "Test Student",
    username: "student",
    providerUserId: "google_12345",
    nonce,
  });

  await assert.rejects(
    async () => {
      await oauthService.loginWithGoogleCredential(
        "expired_nonce_credential",
        { ip: "127.0.0.1", userAgent: "test-browser" },
        mockVerify,
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 401);
      assert.equal(err.code, "ONE_TAP_NONCE_INVALID");
      return true;
    },
  );
});

await test("Test 5 (Cleanup): Nonce issuance cleans up nonces with expires_at < now()", async () => {
  const fakeDb = createFakeNonceDatabase();
  const { oauthService, nonces } = createTestContext(fakeDb);

  // Pre-seed an expired nonce
  const expiredHash = hashToken("expired_random_nonce_value");
  nonces.push({
    token_hash: expiredHash,
    expires_at: new Date(Date.now() - 50_000),
    used_at: null,
  });

  // Pre-seed an active valid nonce
  const activeHash = hashToken("active_random_nonce_value");
  nonces.push({
    token_hash: activeHash,
    expires_at: new Date(Date.now() + 100_000),
    used_at: null,
  });

  assert.equal(nonces.length, 2);

  // Issuing a new nonce triggers opportunistic cleanup
  await oauthService.createGoogleOneTapNonce();

  assert.equal(
    nonces.some((n) => n.token_hash === expiredHash),
    false,
    "Expired nonce must be purged",
  );
  assert.equal(
    nonces.some((n) => n.token_hash === activeHash),
    true,
    "Active nonce must remain",
  );
});

await test("Google disabled: every Google entry point fails closed, GitHub is unaffected", async () => {
  const { oauthService, nonces } = createTestContext(undefined, {
    googleSignInEnabled: async () => false,
  });
  const unavailable = (err: unknown) => {
    assert.ok(err instanceof AppError);
    assert.equal(err.statusCode, 403);
    assert.equal(err.code, "GOOGLE_SIGN_IN_UNAVAILABLE");
    return true;
  };
  const page = "http://localhost:3000/auth/callback";

  await assert.rejects(
    async () => oauthService.createAuthorizationUrl("google", page),
    unavailable,
  );

  // The refusal comes before the state is checked or the provider called.
  const realFetch = globalThis.fetch;
  let fetched = false;
  globalThis.fetch = (async () => {
    fetched = true;
    throw new Error("must not be called");
  }) as typeof fetch;
  try {
    await assert.rejects(
      async () =>
        oauthService.resolveCallbackProfile(
          { provider: "google", code: "x", state: "s" } as never,
          "not-a-valid-cookie",
        ),
      unavailable,
    );
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(fetched, false);

  await assert.rejects(
    async () => oauthService.createGoogleOneTapNonce(),
    unavailable,
  );
  assert.equal(nonces.length, 0);

  let verified = false;
  await assert.rejects(
    async () =>
      oauthService.loginWithGoogleCredential(
        "cred",
        { ip: "127.0.0.1", userAgent: null },
        async () => {
          verified = true;
          throw new Error("must not be called");
        },
      ),
    unavailable,
  );
  assert.equal(verified, false);

  const github = await oauthService.createAuthorizationUrl("github", page);
  assert.match(github.url, /^https:\/\/github\.com\//);

  const publicConfig = await oauthService.getPublicConfig();
  assert.equal(publicConfig.googleSignInAvailable, false);
  assert.equal(publicConfig.googleClientId, "");
});

await test("Google enabled: the public config says it is available", async () => {
  const { oauthService } = createTestContext();
  const publicConfig = await oauthService.getPublicConfig();
  assert.equal(publicConfig.googleSignInAvailable, true);
});

await test("a blocked person's Google sign-in is refused before anything is written", async () => {
  setPersonBlockProvider(({ email }) => email === "student@example.com");
  try {
    for (const accounts of [
      {},
      { emailUser: makeUser({ id: "usr_email" }) },
      { linkedUser: makeUser() },
    ] satisfies AccountsState[]) {
      const { oauthService, calls, sessions, otpSends, emails, queries } =
        createTestContext(undefined, { accounts });
      await assert.rejects(
        oauthService.login("google", googleProfile, signInRequest),
        rejectsWith(403, "ACCOUNT_BLOCKED"),
      );
      assert.deepEqual(calls, [], "no account, link or sign-in is written");
      assert.equal(sessions.length, 0);
      assert.equal(otpSends.length, 0);
      assert.equal(emails.length, 0);
      assert.deepEqual(
        insertedRows(queries, "auth_audit_events").map((row) => [
          row.event,
          row.reason,
        ]),
        [["link.rejected", "ACCOUNT_BLOCKED"]],
      );
    }
  } finally {
    setPersonBlockProvider(null);
  }
});

await test("Google links to an account whose email was proven, tells its owner, and signs in", async () => {
  const verifiedAt = new Date("2026-01-01T00:00:00Z");
  const emailUser = makeUser({
    id: "usr_verified",
    email_verified_at: verifiedAt,
  });
  const { oauthService, calls, sessions, emails, queries } = createTestContext(
    undefined,
    { accounts: { emailUser } },
  );

  const result = await oauthService.login(
    "google",
    googleProfile,
    signInRequest,
  );

  assert.ok("session" in result);
  assert.equal(result.user.id, "usr_verified");
  assert.deepEqual(
    calls.map((call) => call.name),
    ["linkOauthAccount", "syncProviderAvatar"],
    "nothing else is changed: the email stays as proven",
  );
  assert.deepEqual(calls[0]?.args[0], {
    userId: "usr_verified",
    provider: "google",
    providerUserId: "google_12345",
    providerEmail: "student@example.com",
  });
  assert.equal(
    (calls[0]?.args[1] as DatabaseExecutor).isTransaction,
    true,
    "the link is made in the audit entry's transaction",
  );
  assert.equal(sessions[0]?.user.email_verified_at, verifiedAt);
  assert.deepEqual(sessions[0]?.options, { authMethod: "google" });

  assert.equal(emails.length, 1);
  assert.equal(emails[0]?.to, "student@example.com");
  assert.equal(
    emails[0]?.content.subject,
    "Google was connected to your Test Academy account",
  );
  assert.match(emails[0]?.content.text ?? "", /\/settings\/security/u);

  const audit = insertedRows(queries, "auth_audit_events");
  assert.deepEqual(
    audit.map((row) => [row.event, row.method, row.subject_user_id]),
    [["link.created", "auto_verified", "usr_verified"]],
  );
});

await test("an email that fails to send does not fail the sign-in", async () => {
  const { oauthService, sessions } = createTestContext(undefined, {
    accounts: { emailUser: makeUser({ id: "usr_verified" }) },
    failEmail: true,
  });
  const result = await oauthService.login(
    "google",
    googleProfile,
    signInRequest,
  );
  assert.ok("session" in result);
  assert.equal(sessions.length, 1);
});

await test("an account whose email was never proven gets a code, not a session", async () => {
  const emailUser = makeUser({
    id: "usr_unverified",
    email: "student@example.com",
    email_verified_at: null,
  });
  const { oauthService, calls, sessions, otpSends, emails, queries } =
    createTestContext(undefined, { accounts: { emailUser } });

  const before = Date.now();
  const result = await oauthService.login(
    "google",
    googleProfile,
    signInRequest,
  );

  assert.ok("challenge" in result);
  assert.match(
    result.challenge.challengeId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
  );
  assert.equal(result.challenge.maskedEmail, "s***@example.com");
  assert.equal(sessions.length, 0, "nobody is signed in");
  assert.deepEqual(calls, [], "nothing is linked");
  assert.equal(emails.length, 0);
  assert.deepEqual(otpSends, [
    { email: "student@example.com", requester: { ip: "203.0.113.7" } },
  ]);

  const [challenge] = insertedRows(queries, "oauth_link_challenges");
  assert.ok(challenge);
  assert.equal(challenge.id, result.challenge.challengeId);
  assert.equal(challenge.user_id, "usr_unverified");
  assert.equal(challenge.provider, "google");
  assert.equal(challenge.provider_user_id, "google_12345");
  assert.equal(challenge.provider_email, "student@example.com");
  const expiresIn = new Date(challenge.expires_at as string).getTime() - before;
  assert.ok(
    expiresIn >= 10 * 60_000 - 1_000 && expiresIn <= 10 * 60_000 + 5_000,
  );

  assert.deepEqual(
    insertedRows(queries, "auth_audit_events").map((row) => [
      row.event,
      row.subject_user_id,
    ]),
    [["link.challenge_sent", "usr_unverified"]],
  );
});

await test("a link another request made first signs in as usual", async () => {
  const { oauthService, sessions, emails, queries } = createTestContext(
    undefined,
    {
      accounts: {
        emailUser: makeUser({ id: "usr_verified" }),
        linkResult: "already_same_user",
      },
    },
  );
  const result = await oauthService.login(
    "google",
    googleProfile,
    signInRequest,
  );
  assert.ok("session" in result);
  assert.equal(result.user.id, "usr_verified");
  assert.equal(sessions.length, 1);
  assert.equal(emails.length, 0, "the request that linked told the owner");
  assert.deepEqual(insertedRows(queries, "auth_audit_events"), []);
});

await test("a link lost to another Google account is a mismatch", async () => {
  const { oauthService, sessions, emails, queries } = createTestContext(
    undefined,
    {
      accounts: {
        emailUser: makeUser({ id: "usr_verified" }),
        linkResult: "conflict",
      },
    },
  );
  await assert.rejects(
    oauthService.login("google", googleProfile, signInRequest),
    rejectsWith(409, "GOOGLE_ACCOUNT_MISMATCH"),
  );
  assert.equal(sessions.length, 0);
  assert.equal(emails.length, 0);
  assert.deepEqual(
    insertedRows(queries, "auth_audit_events").map((row) => [
      row.event,
      row.reason,
    ]),
    [["link.rejected", "GOOGLE_ACCOUNT_MISMATCH"]],
  );
});

await test("an account linked to a different Google account is a mismatch, with nothing written", async () => {
  const { oauthService, calls, sessions } = createTestContext(undefined, {
    accounts: {
      emailUser: makeUser({ id: "usr_verified" }),
      linkedSub: "other",
    },
  });
  await assert.rejects(
    oauthService.login("google", googleProfile, signInRequest),
    rejectsWith(409, "GOOGLE_ACCOUNT_MISMATCH"),
  );
  assert.deepEqual(calls, []);
  assert.equal(sessions.length, 0);
});

await test("signing in with a known Google account whose email changed keeps the account's email", async () => {
  const linkedUser = makeUser({ id: "usr_linked", email: "old@example.com" });
  const { oauthService, calls, sessions, emails } = createTestContext(
    undefined,
    { accounts: { linkedUser } },
  );
  const result = await oauthService.login(
    "google",
    { ...googleProfile, email: "New@Example.com" },
    signInRequest,
  );
  assert.ok("session" in result);
  assert.equal(result.user.email, "old@example.com");
  assert.deepEqual(
    calls.map((call) => call.name),
    ["recordOauthSignIn", "syncProviderAvatar"],
  );
  assert.deepEqual(calls[0]?.args, [
    {
      provider: "google",
      providerUserId: "google_12345",
      providerEmail: "new@example.com",
    },
  ]);
  assert.equal(sessions[0]?.user.email, "old@example.com");
  assert.equal(emails.length, 0);
});

await test("a deactivated account is refused whether matched by Google account or email", async () => {
  for (const accounts of [
    { linkedUser: makeUser({ is_deleted: true }) },
    { emailUser: makeUser({ is_deleted: true }) },
  ] satisfies AccountsState[]) {
    const { oauthService, calls } = createTestContext(undefined, { accounts });
    await assert.rejects(
      oauthService.login("google", googleProfile, signInRequest),
      rejectsWith(403, "ACCOUNT_DEACTIVATED"),
    );
    assert.deepEqual(calls, []);
  }
});

await test("a new Google account with a new email makes an account with the link", async () => {
  const { oauthService, calls, queries } = createTestContext(undefined, {
    accounts: {},
  });
  const result = await oauthService.login(
    "google",
    googleProfile,
    signInRequest,
  );
  assert.ok("session" in result);
  assert.deepEqual(
    calls.map((call) => call.name),
    ["createUser"],
  );
  const created = calls[0]?.args[0] as {
    oauth: unknown;
    emailVerified: boolean;
  };
  assert.equal(created.emailVerified, true);
  assert.deepEqual(created.oauth, {
    provider: "google",
    providerUserId: "google_12345",
    providerEmail: "student@example.com",
  });
  assert.deepEqual(
    insertedRows(queries, "auth_audit_events").map((row) => [
      row.event,
      row.method,
    ]),
    [["link.created", "new_account"]],
  );
});

await test("registering with Google uses the same rules: an unproven email gets a code", async () => {
  const { oauthService, calls, sessions, otpSends } = createTestContext(
    undefined,
    {
      accounts: {
        emailUser: makeUser({ id: "usr_unverified", email_verified_at: null }),
      },
    },
  );
  const result = await oauthService.register(
    { provider: "google", code: "x", username: "chosen" } as never,
    googleProfile,
    signInRequest,
  );
  assert.ok("challenge" in result);
  assert.deepEqual(calls, []);
  assert.equal(sessions.length, 0);
  assert.equal(otpSends.length, 1);
});

await test("registering with Google keeps the chosen username and name for a new account", async () => {
  const { oauthService, calls } = createTestContext(undefined, {
    accounts: {},
  });
  const result = await oauthService.register(
    {
      provider: "google",
      code: "x",
      username: "chosen",
      displayName: "Chosen Name",
    } as never,
    googleProfile,
    signInRequest,
  );
  assert.ok("session" in result);
  assert.equal(result.statusCode, 201);
  const created = calls[0]?.args[0] as {
    username: string;
    displayName: string;
  };
  assert.equal(created.username, "chosen");
  assert.equal(created.displayName, "Chosen Name");
});

await test("a link whose audit entry fails is taken back, and nobody is told or signed in", async () => {
  const {
    oauthService,
    sessions,
    emails,
    queries,
    transactions,
    failInsertInto,
  } = createTestContext(undefined, {
    accounts: { emailUser: makeUser({ id: "usr_verified" }) },
  });
  failInsertInto.add("auth_audit_events");

  await assert.rejects(
    oauthService.login("google", googleProfile, signInRequest),
    /insert into auth_audit_events failed/u,
  );

  assert.deepEqual(transactions, ["rollback"]);
  assert.deepEqual(insertedRows(queries, "oauth_accounts"), [], "no link");
  assert.equal(emails.length, 0);
  assert.equal(sessions.length, 0);

  // Tried again, the link is made and its owner told, as the first time.
  const retried = await oauthService.login(
    "google",
    googleProfile,
    signInRequest,
  );
  assert.ok("session" in retried);
  assert.equal(insertedRows(queries, "oauth_accounts").length, 1);
  assert.equal(emails.length, 1);
  assert.deepEqual(
    insertedRows(queries, "auth_audit_events").map((row) => row.event),
    ["link.created"],
  );
});

await test("a new account whose audit entry fails is not made", async () => {
  const { oauthService, sessions, queries, transactions, failInsertInto } =
    createTestContext(undefined, { accounts: {} });
  failInsertInto.add("auth_audit_events");

  await assert.rejects(
    oauthService.login("google", googleProfile, signInRequest),
    /insert into auth_audit_events failed/u,
  );
  assert.deepEqual(transactions, ["rollback"]);
  assert.deepEqual(insertedRows(queries, "oauth_accounts"), []);
  assert.equal(sessions.length, 0);
});

await test("a code that cannot be sent leaves no challenge behind", async () => {
  const refused = new AppError(429, "OTP_RESEND_COOLDOWN", "Wait a moment.");
  const { oauthService, queries, transactions } = createTestContext(undefined, {
    accounts: {
      emailUser: makeUser({ id: "usr_unverified", email_verified_at: null }),
    },
    failOtp: refused,
  });
  await assert.rejects(
    oauthService.login("google", googleProfile, signInRequest),
    (err: unknown) => err === refused,
  );
  assert.deepEqual(transactions, [], "nothing was started");
  assert.deepEqual(insertedRows(queries, "oauth_link_challenges"), []);
  assert.deepEqual(insertedRows(queries, "auth_audit_events"), []);
});

await test("a challenge whose audit entry fails is not stored", async () => {
  const { oauthService, queries, transactions, failInsertInto, otpSends } =
    createTestContext(undefined, {
      accounts: {
        emailUser: makeUser({ id: "usr_unverified", email_verified_at: null }),
      },
    });
  failInsertInto.add("auth_audit_events");
  await assert.rejects(
    oauthService.login("google", googleProfile, signInRequest),
    /insert into auth_audit_events failed/u,
  );
  assert.equal(otpSends.length, 1, "the code went out first");
  assert.deepEqual(transactions, ["rollback"]);
  assert.deepEqual(insertedRows(queries, "oauth_link_challenges"), []);
});

await test("two first sign-ins at once: the one that loses signs in to the account the other made", async () => {
  const winner = makeUser({ id: "usr_winner" });
  const { oauthService, calls, sessions, queries } = createTestContext(
    undefined,
    { accounts: { createLosesRaceTo: { linkedUser: winner } } },
  );

  const result = await oauthService.login(
    "google",
    googleProfile,
    signInRequest,
  );

  assert.ok("session" in result);
  assert.equal(result.user.id, "usr_winner");
  assert.deepEqual(
    calls.map((call) => call.name),
    ["createUser", "recordOauthSignIn", "syncProviderAvatar"],
  );
  assert.equal(sessions.length, 1);
  assert.deepEqual(insertedRows(queries, "auth_audit_events"), []);
});

await test("two first sign-ins at once: the loser gets the refusal the account now calls for", async () => {
  const { oauthService, sessions } = createTestContext(undefined, {
    accounts: {
      createLosesRaceTo: {
        emailUser: makeUser({ id: "usr_other" }),
        linkedSub: "another_google_account",
      },
    },
  });
  await assert.rejects(
    oauthService.login("google", googleProfile, signInRequest),
    rejectsWith(409, "GOOGLE_ACCOUNT_MISMATCH"),
  );
  assert.equal(sessions.length, 0);
});

await test("a race lost twice is not retried again", async () => {
  const { oauthService, calls } = createTestContext(undefined, {
    accounts: { createLosesRaceTo: { createLosesRaceTo: {} } },
  });
  await assert.rejects(
    oauthService.login("google", googleProfile, signInRequest),
    (err: unknown) => (err as { code?: unknown }).code === "23505",
  );
  assert.equal(calls.filter((call) => call.name === "createUser").length, 2);
});

await test("a failed notice is logged by its name only, never its text", async () => {
  const warnings: object[] = [];
  const { oauthService } = createTestContext(undefined, {
    accounts: { emailUser: makeUser({ id: "usr_verified" }) },
    failEmail: true,
  });
  await oauthService.login("google", googleProfile, {
    ...signInRequest,
    logger: { warn: (details) => warnings.push(details) },
  });
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(JSON.stringify(warnings[0]), /student@example\.com/u);
  assert.deepEqual(warnings[0], { err: "Error", code: "EENVELOPE" });
});

function linkedGoogle(userId: string, email: string | null = "ada@gmail.com") {
  return {
    id: crypto.randomUUID(),
    user_id: userId,
    provider: "google",
    provider_email: email,
    created_at: new Date("2026-03-01T10:00:00Z"),
  };
}

await test("Connected accounts: the list holds only the caller's Google link", async () => {
  const { oauthService, accounts } = createTestContext();
  accounts.push(linkedGoogle("usr_a"), linkedGoogle("usr_b", "bob@gmail.com"));

  const list = await oauthService.listConnectedAccounts("usr_a");
  assert.deepEqual(list, [
    {
      provider: "google",
      email: "ada@gmail.com",
      linkedAt: new Date("2026-03-01T10:00:00Z"),
    },
  ]);
  assert.deepEqual(await oauthService.listConnectedAccounts("usr_nobody"), []);
});

await test("Connected accounts: removing your own link deletes it and audits it as self, in one transaction", async () => {
  const { oauthService, accounts, queries, transactions } = createTestContext();
  accounts.push(linkedGoogle("usr_a"), linkedGoogle("usr_b", "bob@gmail.com"));

  await oauthService.removeOwnConnectedAccount("usr_a", "203.0.113.7");

  assert.deepEqual(
    accounts.map((a) => a.user_id),
    ["usr_b"],
  );
  assert.deepEqual(transactions, ["commit"]);
  const audit = insertedRows(queries, "auth_audit_events");
  assert.equal(audit.length, 1);
  assert.equal(audit[0]!.event, "link.removed");
  assert.equal(audit[0]!.actor_user_id, "usr_a");
  assert.equal(audit[0]!.subject_user_id, "usr_a");
  assert.equal(audit[0]!.method, "self");
  assert.equal(audit[0]!.ip_hash, hashToken("203.0.113.7"));
});

await test("Connected accounts: staff removing a learner's link audits method staff with the actor", async () => {
  const { database, accounts, queries } = createTestContext();
  accounts.push(linkedGoogle("usr_learner"));

  await removeConnectedAccount(database, {
    userId: "usr_learner",
    actorUserId: "usr_staff",
    method: "staff",
  });

  assert.equal(accounts.length, 0);
  const audit = insertedRows(queries, "auth_audit_events");
  assert.equal(audit.length, 1);
  assert.equal(audit[0]!.event, "link.removed");
  assert.equal(audit[0]!.actor_user_id, "usr_staff");
  assert.equal(audit[0]!.subject_user_id, "usr_learner");
  assert.equal(audit[0]!.method, "staff");
});

await test("Connected accounts: removing when none is linked is quiet and leaves no audit entry", async () => {
  const { oauthService, queries } = createTestContext();

  await oauthService.removeOwnConnectedAccount("usr_a");

  assert.equal(insertedRows(queries, "auth_audit_events").length, 0);
});
