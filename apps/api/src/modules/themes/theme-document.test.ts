import assert from "node:assert/strict";
import { test } from "node:test";

import {
  THEME_DOCUMENT_MAX_BYTES,
  THEME_DOCUMENT_MAX_DEPTH,
  THEME_NAME_MAX_LENGTH,
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
  getThemeJsonSchema,
  isParseableThemeColor,
  themeDocumentSchema,
} from "@veolms/contracts";

import { AppError } from "../../lib/errors.ts";
import { parseThemeDocument } from "./themes.service.ts";

function tokens(): Record<string, string> {
  return Object.fromEntries(THEME_TOKEN_KEYS.map((key) => [key, "#123456"]));
}

function document(overrides: Record<string, unknown> = {}) {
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

function rejected(input: unknown): string[] {
  const result = themeDocumentSchema.safeParse(input);
  if (result.success) assert.fail("the document was accepted");
  return result.error.issues.map((issue) => issue.message);
}

function valid(input: unknown) {
  const result = themeDocumentSchema.safeParse(input);
  if (!result.success) {
    assert.fail(JSON.stringify(result.error.issues));
  }
  return result.data;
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

await test("the token list is the complete 36-token palette", () => {
  assert.equal(THEME_TOKEN_KEYS.length, 36);
  assert.equal(new Set(THEME_TOKEN_KEYS).size, 36);
  assert.ok(THEME_TOKEN_KEYS.includes("--accent-ink"));
  assert.ok(THEME_TOKEN_KEYS.includes("--on-accent-glyph"));
});

await test("light-only, dark-only and two-mode themes are accepted", () => {
  const light = valid({
    ...document(),
    tokens: { light: tokens() },
  });
  assert.deepEqual(Object.keys(light.tokens), ["light"]);

  const dark = valid({
    ...document(),
    tokens: { dark: tokens() },
  });
  assert.deepEqual(Object.keys(dark.tokens), ["dark"]);

  const both = valid(document());
  assert.deepEqual(Object.keys(both.tokens).sort(), ["dark", "light"]);
});

await test("a theme with neither variant is refused", () => {
  assert.match(rejected({ ...document(), tokens: {} }).join(" "), /light|dark/);
});

await test("each supplied variant must carry all 36 tokens", () => {
  for (const key of THEME_TOKEN_KEYS) {
    const light = tokens();
    delete light[key];
    assert.equal(
      themeDocumentSchema.safeParse({
        ...document(),
        tokens: { light },
      }).success,
      false,
      `a light variant missing ${key} was accepted`,
    );

    const dark = tokens();
    delete dark[key];
    assert.equal(
      themeDocumentSchema.safeParse({
        ...document(),
        tokens: { dark },
      }).success,
      false,
      `a dark variant missing ${key} was accepted`,
    );
  }
});

await test("unknown keys are refused at every level", () => {
  assert.match(
    rejected({ ...document(), extra: true }).join(" "),
    /Unrecognized key/,
  );
  // The union's own message is the useful one when a variant is missing; an
  // unknown variant key still fails, with that message instead of Zod's
  // nested "Unrecognized key".
  rejected({
    ...document(),
    tokens: { ...document().tokens, sepia: tokens() },
  });
  assert.match(
    rejected({
      ...document(),
      tokens: {
        light: { ...tokens(), "--not-a-token": "#123456" },
      },
    }).join(" "),
    /Unrecognized key/,
  );
});

await test("name is trimmed, cannot be blank, and is capped", () => {
  assert.equal(valid({ ...document(), name: "  Forest  " }).name, "Forest");
  assert.equal(
    themeDocumentSchema.safeParse({ ...document(), name: "   " }).success,
    false,
  );
  assert.equal(
    themeDocumentSchema.safeParse({
      ...document(),
      name: "x".repeat(THEME_NAME_MAX_LENGTH + 1),
    }).success,
    false,
  );
});

await test("basedOn is optional provenance with a slug-like shape", () => {
  const without = valid({ ...document(), basedOn: undefined });
  assert.equal(without.basedOn, undefined);

  assert.equal(
    valid({ ...document(), basedOn: "veo-onyx" }).basedOn,
    "veo-onyx",
  );
  assert.equal(
    themeDocumentSchema.safeParse({ ...document(), basedOn: "Veo Onyx" })
      .success,
    false,
  );
});

await test("only readable color formats are accepted", () => {
  const accepted = [
    "#abc",
    "#abcd",
    "#aabbcc",
    "#aabbccdd",
    "#AABBCC",
    "transparent",
    "rgb(1, 2, 3)",
    "rgba(1, 2, 3, 0.5)",
    "rgb(100%, 0%, 50%)",
    "rgb(1 2 3 / 50%)",
    "rgba(1 2 3 / 0.25)",
    "hsl(120, 50%, 50%)",
    "hsl(120deg 50% 50%)",
    "hsla(120 50% 50% / 25%)",
  ];
  for (const color of accepted) {
    assert.equal(isParseableThemeColor(color), true, `${color} was refused`);
    assert.equal(
      themeDocumentSchema.safeParse({
        ...document(),
        tokens: {
          light: Object.fromEntries(
            THEME_TOKEN_KEYS.map((key) => [key, color]),
          ),
        },
      }).success,
      true,
      `${color} was refused by the document`,
    );
  }

  const refused = [
    "",
    "red",
    "#12",
    "#12345",
    "#1234567",
    "#123456789",
    "var(--accent)",
    "color-mix(in srgb, red, blue)",
    "url(https://example.test/a.png)",
    "expression(alert(1))",
    "rgb(calc(1), 2, 3)",
    "rgb(1, 2, 3); background: red",
    "rgb(256, 0, 0)",
    "rgb(-1, 0, 0)",
    "rgb(1, 2)",
    "rgb(1, 2, 3 / 0.5, 1)",
    "rgba(1, 2, 3, 2)",
    "hsl(120, 50, 50)",
    "hsl(120, 120%, 50%)",
    "hsl(120 50% 50% 0.5)",
  ];
  for (const color of refused) {
    assert.equal(isParseableThemeColor(color), false, `${color} was accepted`);
  }
});

await test("schemaVersion is a literal and unknown versions are refused", () => {
  assert.equal(
    themeDocumentSchema.safeParse({
      ...document(),
      schemaVersion: THEME_SCHEMA_VERSION + 1,
    }).success,
    false,
  );
});

await test("parseThemeDocument reports stable codes in a fixed order", () => {
  assert.equal(parseThemeDocument(document()).name, "My theme");

  assertAppError(() => parseThemeDocument(null), 400, "THEME_DOCUMENT_INVALID");
  assertAppError(
    () => parseThemeDocument({ ...document(), schemaVersion: 2 }),
    400,
    "THEME_SCHEMA_VERSION_UNSUPPORTED",
  );

  const invalid = assertAppError(
    () =>
      parseThemeDocument({
        ...document(),
        tokens: {
          light: { ...tokens(), "--accent": "var(--accent)" },
        },
      }),
    400,
    "THEME_DOCUMENT_INVALID",
  );
  assert.ok(
    invalid.issues?.some((issue) => issue.path === "/tokens/light/--accent"),
    JSON.stringify(invalid.issues),
  );

  assertAppError(
    () =>
      parseThemeDocument({
        ...document(),
        padding: "x".repeat(THEME_DOCUMENT_MAX_BYTES),
      }),
    413,
    "THEME_DOCUMENT_TOO_LARGE",
  );

  let deep: unknown[] = [];
  const root = deep;
  for (let level = 0; level < THEME_DOCUMENT_MAX_DEPTH; level += 1) {
    const next: unknown[] = [];
    deep.push(next);
    deep = next;
  }
  assertAppError(
    () => parseThemeDocument({ ...document(), deep: root }),
    400,
    "THEME_DOCUMENT_TOO_DEEP",
  );
});

await test("the JSON Schema is generated, frozen and covers every rule it can express", () => {
  const first = getThemeJsonSchema();
  const second = getThemeJsonSchema();
  assert.equal(first, second, "the schema should be computed once");
  assert.equal(first.$id, THEME_SCHEMA_ID);
  assert.equal(first.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(first.type, "object");
  assert.equal(first.additionalProperties, false);
  assert.deepEqual(first.required, ["schemaVersion", "name", "tokens"]);

  const properties = first.properties as Record<
    string,
    Record<string, unknown>
  >;
  const tokens = properties.tokens as {
    anyOf: Array<{
      required: string[];
      properties: Record<
        string,
        {
          properties: Record<string, { pattern?: string; maxLength?: number }>;
          required: string[];
          additionalProperties: boolean;
        }
      >;
    }>;
  };

  assert.equal(tokens.anyOf.length, 3);
  const both = tokens.anyOf.find(
    (branch) =>
      branch.required.includes("light") && branch.required.includes("dark"),
  );
  assert.ok(both);
  const light = both.properties.light!;
  assert.deepEqual([...light.required].sort(), [...THEME_TOKEN_KEYS].sort());
  assert.equal(light.additionalProperties, false);

  const accent = light.properties["--accent"]!;
  assert.equal(accent.maxLength, 64);
  const pattern = new RegExp(accent.pattern!, "u");
  assert.equal(pattern.test("#abc"), true);
  assert.equal(pattern.test("rgb(1, 2, 3)"), true);
  assert.equal(pattern.test("transparent"), true);
  assert.equal(pattern.test("var(--accent)"), false);
  assert.equal(pattern.test("color-mix(in srgb, red, blue)"), false);
  assert.equal(pattern.test("url(https://example.test/a.png)"), false);
});
