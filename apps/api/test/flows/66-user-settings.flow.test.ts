/**
 * A learner's settings.json, through the real API and database: one file per
 * account, saved from empty, read back, replaced under a revision guard, and
 * isolated from other accounts. Invalid or oversized files answer with stable
 * codes, and the versioned JSON Schemas are public and deterministic.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SETTINGS_ACCOUNT_HEADER,
  SETTINGS_SCHEMA_ID,
  SETTINGS_SCHEMA_VERSION,
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
  type SettingsDocument,
  type SettingsRecord,
  type SettingsResponse,
  type SettingsRevisionDetailResponse,
  type SettingsRevisionListResponse,
  type SettingsRevisionSummary,
  type ThemeDocument,
  type ThemeTokenSet,
  type ThemeTokens,
} from "@veolms/contracts";

import {
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const ana = await signedUpLearner(flow, "themesa");
const tim = await signedUpLearner(flow, "settingstim");
const cory = await signedUpLearner(flow, "themesc");
const dana = await signedUpLearner(flow, "themesd");
const eric = await signedUpLearner(flow, "themese");
const visitor = flow.visitor();

interface ApiError {
  code?: string;
  message?: string;
  issues?: Array<{ path: string; message: string }>;
}

function palette(color = "#123456"): ThemeTokenSet {
  return Object.fromEntries(
    THEME_TOKEN_KEYS.map((key) => [key, color]),
  ) as ThemeTokenSet;
}

function themeDocument(
  name: string,
  tokens: ThemeTokens = { light: palette(), dark: palette() },
): ThemeDocument {
  return {
    $schema: THEME_SCHEMA_ID,
    schemaVersion: THEME_SCHEMA_VERSION,
    name,
    basedOn: "graphite",
    tokens,
  };
}

/**
 * Valid fixtures use the shared ThemeTokens type. Deliberately invalid ones
 * pass loose token maps and are intentionally rejected by the server.
 */
function settingsDocument(
  name: string,
  tokens?: ThemeTokens,
  overrides: Record<string, unknown> = {},
): SettingsDocument {
  return {
    $schema: SETTINGS_SCHEMA_ID,
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    methods: { theme: themeDocument(name, tokens) },
    ...overrides,
  };
}

function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

function refused(
  response: {
    status: number;
    body: { error?: ApiError } & Record<string, unknown>;
  },
  status: number,
  code: string,
): ApiError {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(response.body.error?.code, code, JSON.stringify(response.body));
  return response.body.error!;
}

async function createSettings(
  client: FlowClient,
  name: string,
  tokens?: ThemeTokens,
): Promise<SettingsRecord> {
  return ok<SettingsRecord>(
    await client.post("/v1/settings", {
      settings: settingsDocument(name, tokens),
    }),
    201,
  );
}

async function readSettings(client: FlowClient): Promise<SettingsResponse> {
  return ok<SettingsResponse>(await client.get("/v1/settings"));
}

await test("a learner saves, reads and replaces one settings.json", async () => {
  assert.deepEqual(await readSettings(ana.client), { settings: null });

  const created = await createSettings(ana.client, "Forest");
  assert.equal(created.revision, 1);
  assert.deepEqual(created.settings, settingsDocument("Forest"));

  assert.deepEqual(await readSettings(ana.client), { settings: created });

  // Both modes were supplied; removing dark keeps exactly the light mode.
  const lightOnly = ok<SettingsRecord>(
    await ana.client.put("/v1/settings", {
      revision: created.revision,
      settings: settingsDocument("Forest Light", { light: palette("#fafafa") }),
    }),
  );
  assert.equal(lightOnly.revision, 2);
  assert.deepEqual(Object.keys(lightOnly.settings.methods.theme.tokens), [
    "light",
  ]);

  // And removing light keeps exactly the dark mode.
  const darkOnly = ok<SettingsRecord>(
    await ana.client.put("/v1/settings", {
      revision: lightOnly.revision,
      settings: settingsDocument("Forest Dark", { dark: palette("#101010") }),
    }),
  );
  assert.equal(darkOnly.revision, 3);
  assert.deepEqual(Object.keys(darkOnly.settings.methods.theme.tokens), [
    "dark",
  ]);

  // Revision 1 is now stale.
  refused(
    await ana.client.put("/v1/settings", {
      revision: 1,
      settings: settingsDocument("Too late"),
    }),
    409,
    "SETTINGS_REVISION_CONFLICT",
  );

  assert.deepEqual(await readSettings(ana.client), { settings: darkOnly });
});

await test("a second create is refused and leaves the saved file alone", async () => {
  const created = await createSettings(cory.client, "Only One");

  refused(
    await cory.client.post("/v1/settings", {
      settings: settingsDocument("A Second File"),
    }),
    409,
    "SETTINGS_ALREADY_EXISTS",
  );

  assert.deepEqual(await readSettings(cory.client), { settings: created });
});

await test("a learner cannot read or replace someone else's settings.json", async () => {
  const mine = await createSettings(dana.client, "Dana Only");

  const theirSettings = await readSettings(eric.client);
  assert.notDeepEqual(theirSettings.settings, mine);
  assert.equal(theirSettings.settings, null);

  refused(
    await eric.client.put("/v1/settings", {
      revision: mine.revision,
      settings: settingsDocument("Hijacked"),
    }),
    404,
    "SETTINGS_NOT_FOUND",
  );

  // The owner still has the untouched file.
  assert.deepEqual(await readSettings(dana.client), { settings: mine });
});

await test("the expected account header must match the signed-in session", async () => {
  const danaBefore = await readSettings(dana.client);
  const wrongAccount = { [SETTINGS_ACCOUNT_HEADER]: dana.userId };

  refused(
    await tim.client.request("GET", "/v1/settings", undefined, wrongAccount),
    409,
    "SETTINGS_ACCOUNT_MISMATCH",
  );
  refused(
    await tim.client.request(
      "POST",
      "/v1/settings",
      { settings: settingsDocument("Wrong Account") },
      wrongAccount,
    ),
    409,
    "SETTINGS_ACCOUNT_MISMATCH",
  );
  refused(
    await tim.client.request(
      "PUT",
      "/v1/settings",
      { revision: 1, settings: settingsDocument("Wrong Account") },
      wrongAccount,
    ),
    409,
    "SETTINGS_ACCOUNT_MISMATCH",
  );

  // Refused requests wrote nothing for either account.
  assert.equal((await readSettings(tim.client)).settings, null);
  assert.deepEqual(await readSettings(dana.client), danaBefore);

  // A header naming the signed-in account is accepted.
  assert.deepEqual(
    ok<SettingsResponse>(
      await tim.client.request("GET", "/v1/settings", undefined, {
        [SETTINGS_ACCOUNT_HEADER]: tim.userId,
      }),
    ),
    { settings: null },
  );
});

await test("a file that was never saved cannot be replaced", async () => {
  refused(
    await tim.client.put("/v1/settings", {
      revision: 1,
      settings: settingsDocument("Nothing Saved"),
    }),
    404,
    "SETTINGS_NOT_FOUND",
  );
  assert.equal((await readSettings(tim.client)).settings, null);
});

await test("invalid documents answer with stable codes and the offending path", async () => {
  // The deliberately invalid fixtures diverge from the strict shared token
  // set; build them as loose records in the request body itself.
  const invalidTokens = (): Record<string, string> => ({ ...palette() });
  const looseDocument = (tokens: Record<string, unknown>) => ({
    $schema: SETTINGS_SCHEMA_ID,
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    methods: {
      theme: {
        $schema: THEME_SCHEMA_ID,
        schemaVersion: THEME_SCHEMA_VERSION,
        name: "Invalid",
        basedOn: "graphite",
        tokens,
      },
    },
  });
  refused(
    await ana.client.post("/v1/settings", {
      settings: looseDocument({}),
    }),
    400,
    "SETTINGS_DOCUMENT_INVALID",
  );

  const missingToken = invalidTokens();
  delete missingToken["--track"];
  refused(
    await ana.client.post("/v1/settings", {
      settings: looseDocument({ light: missingToken }),
    }),
    400,
    "SETTINGS_DOCUMENT_INVALID",
  );

  const unknownToken = invalidTokens();
  unknownToken["--not-a-token"] = "#123456";
  refused(
    await ana.client.post("/v1/settings", {
      settings: looseDocument({ light: unknownToken }),
    }),
    400,
    "SETTINGS_DOCUMENT_INVALID",
  );

  const badColor = invalidTokens();
  badColor["--accent"] = "var(--accent)";
  const colorError = refused(
    await ana.client.post("/v1/settings", {
      settings: looseDocument({ light: badColor }),
    }),
    400,
    "SETTINGS_DOCUMENT_INVALID",
  );
  assert.ok(
    colorError.issues?.some(
      (issue) => issue.path === "/methods/theme/tokens/light/--accent",
    ),
    JSON.stringify(colorError.issues),
  );

  refused(
    await ana.client.post("/v1/settings", {
      settings: settingsDocument("Unknown Field", undefined, { extra: true }),
    }),
    400,
    "SETTINGS_DOCUMENT_INVALID",
  );

  refused(
    await ana.client.post("/v1/settings", {
      settings: settingsDocument("Unsupported Envelope", undefined, {
        settingsVersion: SETTINGS_SCHEMA_VERSION + 1,
      }),
    }),
    400,
    "SETTINGS_SCHEMA_VERSION_UNSUPPORTED",
  );

  refused(
    await ana.client.post("/v1/settings", {
      settings: settingsDocument("Unsupported Theme", undefined, {
        methods: {
          theme: {
            ...themeDocument("Unsupported Theme"),
            schemaVersion: THEME_SCHEMA_VERSION + 1,
          },
        },
      }),
    }),
    400,
    "THEME_SCHEMA_VERSION_UNSUPPORTED",
  );

  refused(
    await ana.client.post("/v1/settings", {
      settings: {
        ...settingsDocument("Too Large"),
        padding: "x".repeat(100_000),
      },
    }),
    413,
    "SETTINGS_DOCUMENT_TOO_LARGE",
  );

  let deep: unknown[] = [];
  const root = deep;
  for (let level = 0; level < 20; level += 1) {
    const next: unknown[] = [];
    deep.push(next);
    deep = next;
  }
  refused(
    await ana.client.post("/v1/settings", {
      settings: { ...settingsDocument("Too Deep"), deep: root },
    }),
    400,
    "SETTINGS_DOCUMENT_TOO_DEEP",
  );
});

await test("request bodies are strict about the envelope fields", async () => {
  refused(
    await ana.client.post("/v1/settings", {
      settings: settingsDocument("Strict Request"),
      visibility: "public",
    }),
    400,
    "REQUEST_VALIDATION_FAILED",
  );
});

await test("the JSON Schemas are public, stable and describe the envelope", async () => {
  const settingsFirst = ok<Record<string, unknown>>(
    await visitor.get("/v1/settings-schema/v1"),
  );
  const settingsSecond = ok<Record<string, unknown>>(
    await visitor.get("/v1/settings-schema/v1"),
  );
  assert.deepEqual(settingsFirst, settingsSecond);
  assert.equal(settingsFirst.$id, SETTINGS_SCHEMA_ID);
  assert.equal(
    settingsFirst.$schema,
    "https://json-schema.org/draft/2020-12/schema",
  );
  const properties = settingsFirst.properties as Record<string, unknown>;
  assert.ok(properties.methods);

  const themeFirst = ok<Record<string, unknown>>(
    await visitor.get("/v1/theme-schema/v1"),
  );
  assert.equal(themeFirst.$id, THEME_SCHEMA_ID);
  const themeProperties = themeFirst.properties as Record<string, unknown>;
  assert.ok(themeProperties.tokens);
});

await test("settings routes need a session, but the schema endpoints do not", async () => {
  refused(await visitor.get("/v1/settings"), 401, "UNAUTHORIZED");
  refused(
    await visitor.post("/v1/settings", {
      settings: settingsDocument("No Session"),
    }),
    401,
    "UNAUTHORIZED",
  );
  refused(
    await visitor.put("/v1/settings", {
      revision: 1,
      settings: settingsDocument("No Session"),
    }),
    401,
    "UNAUTHORIZED",
  );
});

await test("applying a palette already in history updates settings without duplicating the revision", async () => {
  const learner = await signedUpLearner(flow, "themesf");
  const warm = {
    light: palette("#123456"),
    dark: palette("#123456"),
  };
  const cool = {
    light: palette("#654321"),
    dark: palette("#654321"),
  };
  const created = ok<SettingsRecord>(
    await learner.client.post("/v1/settings", {
      settings: settingsDocument("Warm", warm),
    }),
    201,
  );
  const coolApplied = ok<SettingsRecord>(
    await learner.client.post("/v1/settings/apply", {
      revision: created.revision,
      settings: settingsDocument("Cool", cool),
    }),
  );
  assert.equal(coolApplied.revision, 2);

  const before = ok<SettingsRevisionListResponse>(
    await learner.client.get("/v1/settings/revisions"),
  );
  assert.deepEqual(
    before.revisions.map((revision) => revision.sequence),
    [2, 1],
  );

  // Reverting to Warm restores its palette and advances the file revision, but
  // the Warm snapshot is already in history so no third entry is added.
  const reverted = ok<SettingsRecord>(
    await learner.client.post("/v1/settings/apply", {
      revision: coolApplied.revision,
      settings: settingsDocument("Warm Again", warm),
    }),
  );
  assert.equal(reverted.revision, 3);
  assert.deepEqual(reverted.settings.methods.theme.tokens, warm);
  const afterRevert = ok<SettingsRevisionListResponse>(
    await learner.client.get("/v1/settings/revisions"),
  );
  assert.deepEqual(
    afterRevert.revisions.map((revision) => revision.sequence),
    [2, 1],
  );
  assert.equal(afterRevert.revisions[0]!.themeName, "Cool");
  assert.equal(afterRevert.revisions[1]!.themeName, "Warm");

  // Returning to Cool is deduplicated the same way.
  const coolAgain = ok<SettingsRecord>(
    await learner.client.post("/v1/settings/apply", {
      revision: reverted.revision,
      settings: settingsDocument("Cool Again", cool),
    }),
  );
  assert.equal(coolAgain.revision, 4);
  const afterSecondReturn = ok<SettingsRevisionListResponse>(
    await learner.client.get("/v1/settings/revisions"),
  );
  assert.deepEqual(
    afterSecondReturn.revisions.map((revision) => revision.sequence),
    [2, 1],
  );
});

await test("spaces and capitals in a colour do not make a new revision", async () => {
  const learner = await signedUpLearner(flow, "themesg");
  const created = ok<SettingsRecord>(
    await learner.client.post("/v1/settings", {
      settings: settingsDocument("Mine", { dark: palette("rgb(1,2,3)") }),
    }),
    201,
  );
  const spaced = ok<SettingsRecord>(
    await learner.client.post("/v1/settings/apply", {
      revision: created.revision,
      settings: settingsDocument("Mine", { dark: palette("RGB(1, 2, 3)") }),
    }),
  );
  const sequences = async () =>
    ok<SettingsRevisionListResponse>(
      await learner.client.get("/v1/settings/revisions"),
    ).revisions.map((revision) => revision.sequence);
  assert.deepEqual(await sequences(), [1]);

  // A real change of one channel is a new one.
  ok<SettingsRecord>(
    await learner.client.post("/v1/settings/apply", {
      revision: spaced.revision,
      settings: settingsDocument("Mine", { dark: palette("rgb(1, 2, 30)") }),
    }),
  );
  assert.deepEqual(await sequences(), [2, 1]);

  // Back to the first one, written with a tab: still not listed twice.
  ok<SettingsRecord>(
    await learner.client.post("/v1/settings/apply", {
      revision: spaced.revision + 1,
      settings: settingsDocument("Mine", { dark: palette("Rgb(1,\t2, 3)") }),
    }),
  );
  assert.deepEqual(await sequences(), [2, 1]);
});

await test("settings saved without a history keep the theme they started with", async () => {
  const learner = await signedUpLearner(flow, "themesk");
  const created = await createSettings(learner.client, "Mine");
  // What an older API leaves behind while this version goes live.
  await flow.database
    .deleteFrom("user_settings_revisions")
    .where("owner_id", "=", learner.userId)
    .execute();
  ok<SettingsRecord>(
    await learner.client.post("/v1/settings/apply", {
      revision: created.revision,
      settings: settingsDocument("Next", { dark: palette("#0a0b0c") }),
    }),
  );
  const { revisions } = ok<SettingsRevisionListResponse>(
    await learner.client.get("/v1/settings/revisions"),
  );
  assert.deepEqual(
    revisions.map((revision) => [revision.sequence, revision.themeName]),
    [
      [2, "Next"],
      [1, "Mine"],
    ],
  );
});

await test("a revision is renamed and read by its owner only, and a broken name is refused", async () => {
  const owner = await signedUpLearner(flow, "themesh");
  const other = await signedUpLearner(flow, "themesi");
  await createSettings(owner.client, "Mine");
  const list = async () =>
    ok<SettingsRevisionListResponse>(
      await owner.client.get("/v1/settings/revisions"),
    ).revisions;
  const [first] = await list();
  assert.equal(first!.displayName, null);
  const path = `/v1/settings/revisions/${first!.id}`;

  const renamed = ok<SettingsRevisionSummary>(
    await owner.client.patch(path, { name: "  Evening  " }),
  );
  assert.equal(renamed.displayName, "Evening");
  refused(
    await owner.client.patch(path, { name: "A\u0000B" }),
    400,
    "INVALID_CHARACTERS",
  );
  assert.equal((await list())[0]!.displayName, "Evening");

  const detail = ok<SettingsRevisionDetailResponse>(
    await owner.client.get(path),
  );
  assert.equal(detail.revision.settings.methods.theme.name, "Mine");

  refused(await other.client.get(path), 404, "SETTINGS_REVISION_NOT_FOUND");
  refused(
    await other.client.patch(path, { name: "Theirs" }),
    404,
    "SETTINGS_REVISION_NOT_FOUND",
  );
});

await flow.close();
