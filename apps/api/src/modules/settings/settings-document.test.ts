import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SETTINGS_DOCUMENT_MAX_BYTES,
  SETTINGS_DOCUMENT_MAX_DEPTH,
  SETTINGS_SCHEMA_ID,
  SETTINGS_SCHEMA_VERSION,
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
  getSettingsJsonSchema,
  settingsDocumentSchema,
} from "@veolms/contracts";

import { AppError } from "../../lib/errors.ts";
import { parseSettingsDocument } from "./settings.service.ts";

function tokens(): Record<string, string> {
  return Object.fromEntries(THEME_TOKEN_KEYS.map((key) => [key, "#123456"]));
}

function theme(overrides: Record<string, unknown> = {}) {
  return {
    $schema: THEME_SCHEMA_ID,
    schemaVersion: THEME_SCHEMA_VERSION,
    name: "My theme",
    basedOn: "graphite",
    tokens: {
      light: tokens(),
      dark: tokens(),
    },
    ...overrides,
  };
}

function settings(overrides: Record<string, unknown> = {}) {
  return {
    $schema: SETTINGS_SCHEMA_ID,
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    methods: { theme: theme() },
    ...overrides,
  };
}

function assertAppError(
  work: () => unknown,
  statusCode: number,
  code: string,
): AppError {
  try {
    work();
  } catch (error) {
    assert.ok(error instanceof AppError, `expected AppError, got ${error}`);
    assert.equal(error.statusCode, statusCode);
    assert.equal(error.code, code);
    return error;
  }
  assert.fail(`expected ${code}, nothing was thrown`);
}

await test("a settings document stores the theme method inside the envelope", () => {
  const parsed = parseSettingsDocument(settings());
  assert.equal(parsed.settingsVersion, SETTINGS_SCHEMA_VERSION);
  assert.equal(parsed.methods.theme.name, "My theme");

  // `$schema` is optional on the envelope.
  const withoutSchema = parseSettingsDocument({
    ...settings(),
    $schema: undefined,
  });
  assert.equal(withoutSchema.$schema, undefined);
});

await test("unknown keys are refused at the envelope and theme levels", () => {
  assert.equal(
    settingsDocumentSchema.safeParse({ ...settings(), extra: true }).success,
    false,
  );
  assert.equal(
    settingsDocumentSchema.safeParse({
      ...settings(),
      methods: { ...settings().methods, extra: true },
    }).success,
    false,
  );
  assert.equal(
    settingsDocumentSchema.safeParse({
      ...settings(),
      methods: { theme: { ...theme(), extra: true } },
    }).success,
    false,
  );
});

await test("parseSettingsDocument reports stable codes and exact paths", () => {
  assertAppError(
    () => parseSettingsDocument(null),
    400,
    "SETTINGS_DOCUMENT_INVALID",
  );
  assertAppError(
    () => parseSettingsDocument({ ...settings(), settingsVersion: 2 }),
    400,
    "SETTINGS_SCHEMA_VERSION_UNSUPPORTED",
  );
  assertAppError(
    () =>
      parseSettingsDocument(
        settings({ methods: { theme: { schemaVersion: 2 } } }),
      ),
    400,
    "THEME_SCHEMA_VERSION_UNSUPPORTED",
  );

  const invalidColor = tokens();
  invalidColor["--accent"] = "var(--accent)";
  const invalid = assertAppError(
    () =>
      parseSettingsDocument(
        settings({
          methods: { theme: theme({ tokens: { light: invalidColor } }) },
        }),
      ),
    400,
    "SETTINGS_DOCUMENT_INVALID",
  );
  assert.ok(
    invalid.issues?.some(
      (issue) => issue.path === "/methods/theme/tokens/light/--accent",
    ),
    JSON.stringify(invalid.issues),
  );

  assertAppError(
    () =>
      parseSettingsDocument({
        ...settings(),
        padding: "x".repeat(SETTINGS_DOCUMENT_MAX_BYTES),
      }),
    413,
    "SETTINGS_DOCUMENT_TOO_LARGE",
  );

  let deep: unknown[] = [];
  const root = deep;
  for (let level = 0; level < SETTINGS_DOCUMENT_MAX_DEPTH; level += 1) {
    const next: unknown[] = [];
    deep.push(next);
    deep = next;
  }
  assertAppError(
    () => parseSettingsDocument({ ...settings(), deep: root }),
    400,
    "SETTINGS_DOCUMENT_TOO_DEEP",
  );
});

await test("text a database cannot store is refused before it is saved", () => {
  const nul = assertAppError(
    () =>
      parseSettingsDocument({
        ...settings(),
        methods: { theme: theme({ name: "My\u0000theme" }) },
      }),
    400,
    "SETTINGS_DOCUMENT_INVALID",
  );
  assert.match(nul.message, /cannot be stored/u);

  const keyNul = assertAppError(
    () => parseSettingsDocument({ ...settings(), ["bad\u0000key"]: true }),
    400,
    "SETTINGS_DOCUMENT_INVALID",
  );
  assert.match(keyNul.message, /cannot be stored/u);

  assertAppError(
    () =>
      parseSettingsDocument({
        ...settings(),
        methods: { theme: theme({ name: "My \ud800 theme" }) },
      }),
    400,
    "SETTINGS_DOCUMENT_INVALID",
  );

  // Valid Unicode, including paired surrogates such as emoji, is still kept.
  assert.equal(
    parseSettingsDocument({
      ...settings(),
      methods: { theme: theme({ name: "My 😀 theme" }) },
    }).methods.theme.name,
    "My 😀 theme",
  );
});

await test("very deep input is refused as too deep without serializing it", () => {
  let deep: unknown = null;
  for (let level = 0; level < 5000; level += 1) {
    deep = [deep];
  }
  assertAppError(
    () => parseSettingsDocument({ ...settings(), deep }),
    400,
    "SETTINGS_DOCUMENT_TOO_DEEP",
  );
});

await test("the settings JSON Schema is generated, frozen and covers the envelope", () => {
  const first = getSettingsJsonSchema();
  const second = getSettingsJsonSchema();
  assert.equal(first, second, "the schema should be computed once");
  assert.equal(first.$id, SETTINGS_SCHEMA_ID);
  assert.equal(first.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(first.type, "object");
  assert.equal(first.additionalProperties, false);
  assert.deepEqual(first.required, ["settingsVersion", "methods"]);

  const properties = first.properties as Record<
    string,
    Record<string, unknown>
  >;
  const methods = properties.methods as {
    properties: Record<string, Record<string, unknown>>;
    required: string[];
    additionalProperties: boolean;
  };
  assert.deepEqual(methods.required, ["theme"]);
  assert.equal(methods.additionalProperties, false);
  assert.equal(methods.properties.theme!.$id, undefined);
  assert.equal(
    (methods.properties.theme as { title?: string }).title,
    "VeoLMS theme document",
  );
});
