/**
 * Custom themes, through the real API and database: a learner creates a
 * private theme, lists it, reads it, replaces it (keeping or removing a
 * mode), and deletes it. Ownership is enforced at the query level (another
 * learner sees 404), names are unique per owner ignoring case, an older
 * revision cannot overwrite a newer one, invalid or oversized documents are
 * refused with stable codes, and the versioned JSON Schema is public and
 * deterministic.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
} from "@veolms/contracts";

import {
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const ana = await signedUpLearner(flow, "themesa");
const ben = await signedUpLearner(flow, "themesb");
const visitor = flow.visitor();

interface ThemeTokens {
  light?: Record<string, string>;
  dark?: Record<string, string>;
}

interface ThemeDocumentShape {
  $schema?: string;
  schemaVersion: number;
  name: string;
  basedOn?: string;
  tokens: ThemeTokens;
}

interface ThemeRecord {
  id: string;
  name: string;
  schemaVersion: number;
  visibility: "private" | "public";
  revision: number;
  document: ThemeDocumentShape;
  createdAt: string;
  updatedAt: string;
}

interface ThemeSummary {
  id: string;
  name: string;
  schemaVersion: number;
  visibility: "private" | "public";
  revision: number;
  createdAt: string;
  updatedAt: string;
}

interface ApiError {
  code?: string;
  message?: string;
  issues?: Array<{ path: string; message: string }>;
}

function palette(color = "#123456"): Record<string, string> {
  return Object.fromEntries(THEME_TOKEN_KEYS.map((key) => [key, color]));
}

function themeDocument(
  name: string,
  tokens: ThemeTokens = { light: palette(), dark: palette() },
): ThemeDocumentShape {
  return {
    $schema: THEME_SCHEMA_ID,
    schemaVersion: THEME_SCHEMA_VERSION,
    name,
    basedOn: "graphite",
    tokens,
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

async function createTheme(
  client: FlowClient,
  name: string,
  tokens?: ThemeTokens,
): Promise<ThemeRecord> {
  return ok<ThemeRecord>(
    await client.post("/v1/themes", {
      document: themeDocument(name, tokens),
    }),
    201,
  );
}

async function listThemes(client: FlowClient): Promise<ThemeSummary[]> {
  return ok<{ themes: ThemeSummary[] }>(await client.get("/v1/themes")).themes;
}

await test("a learner creates, lists, reads, replaces and deletes a private theme", async () => {
  const created = await createTheme(ana.client, "Forest");
  assert.equal(created.name, "Forest");
  assert.equal(created.visibility, "private");
  assert.equal(created.revision, 1);
  assert.deepEqual(created.document, themeDocument("Forest"));

  const listed = await listThemes(ana.client);
  assert.deepEqual(
    listed.map((theme) => theme.id),
    [created.id],
  );
  assert.equal(listed[0]!.name, "Forest");
  assert.equal("document" in listed[0]!, false, "the list should stay light");

  const read = ok<ThemeRecord>(
    await ana.client.get(`/v1/themes/${created.id}`),
  );
  assert.deepEqual(read, created);

  // Both modes were supplied; removing dark keeps exactly the light mode.
  const lightOnly = ok<ThemeRecord>(
    await ana.client.put(`/v1/themes/${created.id}`, {
      revision: created.revision,
      document: themeDocument("Forest Light", { light: palette("#fafafa") }),
    }),
  );
  assert.equal(lightOnly.revision, 2);
  assert.deepEqual(Object.keys(lightOnly.document.tokens), ["light"]);

  // And removing light keeps exactly the dark mode.
  const darkOnly = ok<ThemeRecord>(
    await ana.client.put(`/v1/themes/${created.id}`, {
      revision: lightOnly.revision,
      document: themeDocument("Forest Dark", { dark: palette("#101010") }),
    }),
  );
  assert.equal(darkOnly.revision, 3);
  assert.deepEqual(Object.keys(darkOnly.document.tokens), ["dark"]);

  // Revision 1 is now stale.
  refused(
    await ana.client.put(`/v1/themes/${created.id}`, {
      revision: 1,
      document: themeDocument("Too late"),
    }),
    409,
    "THEME_REVISION_CONFLICT",
  );

  assert.deepEqual(ok(await ana.client.delete(`/v1/themes/${created.id}`)), {
    deleted: true,
  });
  refused(
    await ana.client.get(`/v1/themes/${created.id}`),
    404,
    "THEME_NOT_FOUND",
  );
});

await test("another learner cannot read, replace or delete someone else's theme", async () => {
  const mine = await createTheme(ana.client, "Ana Only");

  const benList = await listThemes(ben.client);
  assert.equal(
    benList.some((theme) => theme.id === mine.id),
    false,
    "another learner's theme appeared in the list",
  );

  refused(
    await ben.client.get(`/v1/themes/${mine.id}`),
    404,
    "THEME_NOT_FOUND",
  );
  refused(
    await ben.client.put(`/v1/themes/${mine.id}`, {
      revision: mine.revision,
      document: themeDocument("Hijacked"),
    }),
    404,
    "THEME_NOT_FOUND",
  );
  refused(
    await ben.client.delete(`/v1/themes/${mine.id}`),
    404,
    "THEME_NOT_FOUND",
  );

  // The owner still has the untouched theme.
  assert.deepEqual(
    ok<ThemeRecord>(await ana.client.get(`/v1/themes/${mine.id}`)),
    mine,
  );
});

await test("names are unique per owner, ignoring case, but not across owners", async () => {
  const first = await createTheme(ana.client, "Shared Name");

  refused(
    await ana.client.post("/v1/themes", {
      document: themeDocument("shared name"),
    }),
    409,
    "THEME_NAME_TAKEN",
  );
  refused(
    await ana.client.post("/v1/themes", {
      document: themeDocument("SHARED NAME"),
    }),
    409,
    "THEME_NAME_TAKEN",
  );

  // A different owner may use the same name.
  const benTheme = await createTheme(ben.client, "Shared Name");
  assert.notEqual(benTheme.id, first.id);

  // A rename collides with the other theme's name too.
  const anaOther = await createTheme(ana.client, "Ana Rename Source");
  refused(
    await ana.client.put(`/v1/themes/${anaOther.id}`, {
      revision: anaOther.revision,
      document: themeDocument("Shared Name"),
    }),
    409,
    "THEME_NAME_TAKEN",
  );

  // The failed rename left the row alone.
  assert.equal(
    ok<ThemeRecord>(await ana.client.get(`/v1/themes/${anaOther.id}`)).name,
    "Ana Rename Source",
  );
});

await test("invalid documents answer with stable codes and the offending path", async () => {
  refused(
    await ana.client.post("/v1/themes", {
      document: { ...themeDocument("No Variants"), tokens: {} },
    }),
    400,
    "THEME_DOCUMENT_INVALID",
  );

  const missingToken = palette();
  delete missingToken["--track"];
  refused(
    await ana.client.post("/v1/themes", {
      document: themeDocument("Missing Token", { light: missingToken }),
    }),
    400,
    "THEME_DOCUMENT_INVALID",
  );

  const unknownToken = palette();
  unknownToken["--not-a-token"] = "#123456";
  refused(
    await ana.client.post("/v1/themes", {
      document: themeDocument("Unknown Token", { light: unknownToken }),
    }),
    400,
    "THEME_DOCUMENT_INVALID",
  );

  const badColor = palette();
  badColor["--accent"] = "var(--accent)";
  const colorError = refused(
    await ana.client.post("/v1/themes", {
      document: themeDocument("Bad Color", { light: badColor }),
    }),
    400,
    "THEME_DOCUMENT_INVALID",
  );
  assert.ok(
    colorError.issues?.some((issue) => issue.path === "/tokens/light/--accent"),
    JSON.stringify(colorError.issues),
  );

  refused(
    await ana.client.post("/v1/themes", {
      document: { ...themeDocument("Unknown Field"), extra: true },
    }),
    400,
    "THEME_DOCUMENT_INVALID",
  );

  refused(
    await ana.client.post("/v1/themes", {
      document: {
        ...themeDocument("Unsupported"),
        schemaVersion: THEME_SCHEMA_VERSION + 1,
      },
    }),
    400,
    "THEME_SCHEMA_VERSION_UNSUPPORTED",
  );

  refused(
    await ana.client.post("/v1/themes", {
      document: {
        ...themeDocument("Too Large"),
        padding: "x".repeat(70_000),
      },
    }),
    413,
    "THEME_DOCUMENT_TOO_LARGE",
  );

  let deep: unknown[] = [];
  const root = deep;
  for (let level = 0; level < 12; level += 1) {
    const next: unknown[] = [];
    deep.push(next);
    deep = next;
  }
  refused(
    await ana.client.post("/v1/themes", {
      document: { ...themeDocument("Too Deep"), deep: root },
    }),
    400,
    "THEME_DOCUMENT_TOO_DEEP",
  );
});

await test("visibility cannot be changed through the update route", async () => {
  const theme = await createTheme(ana.client, "Visibility Test");

  refused(
    await ana.client.put(`/v1/themes/${theme.id}`, {
      revision: theme.revision,
      document: themeDocument("Visibility Test"),
      visibility: "public",
    }),
    400,
    "REQUEST_VALIDATION_FAILED",
  );

  const updated = ok<ThemeRecord>(
    await ana.client.put(`/v1/themes/${theme.id}`, {
      revision: theme.revision,
      document: themeDocument("Visibility Test"),
    }),
  );
  assert.equal(updated.visibility, "private");
});

await test("the theme JSON Schema is public, stable and describes both modes", async () => {
  const first = ok<Record<string, unknown>>(
    await visitor.get("/v1/theme-schema/v1"),
  );
  const second = ok<Record<string, unknown>>(
    await visitor.get("/v1/theme-schema/v1"),
  );
  assert.deepEqual(first, second);
  assert.equal(first.$id, THEME_SCHEMA_ID);
  assert.equal(first.$schema, "https://json-schema.org/draft/2020-12/schema");

  const properties = first.properties as Record<string, unknown>;
  const tokens = properties.tokens as { anyOf: unknown[] };
  assert.equal(tokens.anyOf.length, 3);
});

await test("every theme route needs a session, but the schema endpoint does not", async () => {
  refused(await visitor.get("/v1/themes"), 401, "UNAUTHORIZED");
  refused(
    await visitor.post("/v1/themes", { document: themeDocument("No Session") }),
    401,
    "UNAUTHORIZED",
  );
  refused(await visitor.get("/v1/themes/not-a-uuid"), 401, "UNAUTHORIZED");
  refused(await visitor.delete("/v1/themes/not-a-uuid"), 401, "UNAUTHORIZED");
});

await flow.close();
