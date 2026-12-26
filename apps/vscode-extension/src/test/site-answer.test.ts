import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { z } from "zod";

import { readAnswer } from "../site-answer.ts";

const schema = z.strictObject({
  name: z.string(),
  items: z.array(z.strictObject({ id: z.number() })),
  tests: z.discriminatedUnion("format", [
    z.strictObject({ format: z.literal("cases"), n: z.number() }),
    z.strictObject({ format: z.literal("script"), source: z.string() }),
  ]),
  value: z.union([
    z.strictObject({ text: z.string() }),
    z.strictObject({ list: z.array(z.strictObject({ a: z.string() })) }),
  ]),
});
const known = {
  name: "Lab",
  items: [{ id: 1 }, { id: 2 }],
  tests: { format: "cases", n: 3 },
  value: { list: [{ a: "x" }] },
};

describe("readAnswer", () => {
  it("leaves out fields a newer site added, at any depth", () => {
    const newer = {
      ...known,
      added: true,
      items: [{ id: 1, colour: "red" }, { id: 2 }],
      tests: { ...known.tests, retries: 2 },
      value: { list: [{ a: "x", b: "y" }], more: {} },
    };
    const before = structuredClone(newer);
    assert.deepEqual(readAnswer(schema, newer), known);
    assert.deepEqual(newer, before, "what was handed in is not changed");
  });

  it("gives an answer it knows as it is", () => {
    assert.deepEqual(readAnswer(schema, known), known);
  });

  it("still refuses a missing or wrong field, with or without new ones", () => {
    assert.equal(readAnswer(schema, { ...known, name: undefined }), undefined);
    assert.equal(
      readAnswer(schema, { ...known, name: 5, added: true }),
      undefined,
    );
    assert.equal(
      readAnswer(schema, { ...known, value: { text: 5, more: 1 } }),
      undefined,
    );
    assert.equal(readAnswer(schema, undefined), undefined);
  });

  it("still runs a schema's own rules once the new fields are gone", () => {
    const even = z.strictObject({ n: z.number() }).refine((v) => v.n % 2 === 0);
    assert.deepEqual(readAnswer(even, { n: 2, x: 1 }), { n: 2 });
    assert.equal(readAnswer(even, { n: 3, x: 1 }), undefined);
  });
});
