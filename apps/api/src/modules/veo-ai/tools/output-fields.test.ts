/**
 * Each job lists exactly the fields it may return. Zod drops a key the
 * schema does not name, so this holds as long as no schema is open-ended.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { PERSONAL_FIELDS } from "./learner-codes.ts";
import { VEO_AI_TOOLS } from "./tools.ts";

/** What is wrong with a schema, with the path to it. */
function problems(schema: unknown, path: string): string[] {
  const def = (schema as { def?: Record<string, unknown> } | undefined)?.def;
  if (!def) return [`${path}: not a schema`];
  const inner = (value: unknown, at = path) => problems(value, at);
  switch (def.type) {
    case "object": {
      const shape = (schema as z.ZodObject).shape;
      // A strict object has a `never` catchall, a plain one has none.
      const catchall = def.catchall as z.ZodType | undefined;
      return [
        ...(catchall && catchall.def.type !== "never"
          ? [`${path}: lets unnamed fields through`]
          : []),
        ...Object.entries(shape).flatMap(([key, value]) => [
          ...(PERSONAL_FIELDS.has(key) ? [`${path}.${key}: personal`] : []),
          ...inner(value, `${path}.${key}`),
        ]),
      ];
    }
    case "array":
      return inner(def.element, `${path}[]`);
    case "optional":
    case "nullable":
    case "default":
    case "readonly":
      return inner(def.innerType);
    case "union":
      return (def.options as unknown[]).flatMap((option) => inner(option));
    case "tuple":
      return (def.items as unknown[]).flatMap((item) => inner(item));
    case "string":
    case "number":
    case "boolean":
    case "enum":
    case "literal":
    case "null":
      return [];
    default:
      // unknown, any, record, map, transform, custom: could hold anything.
      return [`${path}: ${String(def.type)} could hold anything`];
  }
}

await test("the check sees an open-ended or personal field", () => {
  const bad = z.object({
    a: z.array(z.record(z.string(), z.string())),
    b: z.unknown().nullable(),
    c: z.looseObject({}),
    email: z.string(),
  });
  assert.equal(problems(bad, "x").length, 4);
});

await test("every job names every field it returns, and none is personal", () => {
  const found = VEO_AI_TOOLS.filter((tool) => tool.kind !== "confirm").flatMap(
    (tool) => problems(tool.output, tool.name),
  );
  assert.deepEqual(found, []);
});
