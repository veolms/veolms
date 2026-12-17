import assert from "node:assert/strict";
import { test } from "node:test";

import {
  THEME_NAME_MAX_LENGTH,
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
  getThemeJsonSchema,
  isParseableThemeColor,
  themeDocumentSchema,
} from "@veolms/contracts";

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
    "TRANSPARENT",
    "red",
    "RED",
    "green",
    "yellow",
    "rebeccapurple",
    "rgb(1, 2, 3)",
    "rgba(1, 2, 3, 0.5)",
    "rgb(100%, 0%, 50%)",
    "rgb(1 2 3 / 50%)",
    "rgba(1 2 3 / 0.25)",
    "rgb(1 50% 3)",
    "rgb(255 50% 0 / 25%)",
    "hsl(120, 50%, 50%)",
    "hsl(120deg 50% 50%)",
    "hsla(120 50% 50% / 25%)",
    "hsl(0 0 100 / 0.1)",
    "rgb(1\t2\n3 / 0.5)",
    "rgb(\r\n 1\f2 3 )",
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
    "notacolor",
    "red-ish",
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
    "rgb(1, 2%, 3)",
    "rgba(100%, 0, 0, 0.5)",
    "rgb(1, 50%, 3)",
    "rgba(1, 2, 3, 2)",
    "hsl(120, 50, 50)",
    "hsl(120, 120%, 50%)",
    "hsl(120 50% 50% 0.5)",
    // Only CSS whitespace separates channels; NBSP and other Unicode spaces
    // are not valid CSS whitespace.
    "rgb(1\u00a02\u00a03)",
    "\u00a0rgb(1 2 3)",
    "rgb(1 2 3)\u00a0",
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
