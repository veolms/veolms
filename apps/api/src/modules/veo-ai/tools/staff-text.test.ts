import assert from "node:assert/strict";
import { test } from "node:test";
import { hidesNothing, scrubbed } from "./staff-text.ts";

const codeOf = async (usernames: readonly string[]) =>
  new Map(
    usernames
      .filter((name) => name === "riya.k")
      .map((name) => [name, "L-AAAAAA"]),
  );
const clean = (value: unknown) => scrubbed(value, codeOf);

await test("emails, phone numbers and learners' @names leave a text; staff names stay", async () => {
  assert.equal(
    await clean(
      "Refund riya.k@example.com or +91 98123-45670 (9812345670), see @Riya.K. and @bhupesh",
    ),
    "Refund [email hidden] or [phone hidden] ([phone hidden]), see @L-AAAAAA. and @bhupesh",
  );
  assert.equal(
    await clean("Call +91 - 98123 - 45670 or 2026-12-22@example.com"),
    "Call [phone hidden] or [email hidden]",
  );
  assert.equal(
    await clean("mailto:riya@example.com?x"),
    "mailto:[email hidden]?x",
  );
});

await test("ids, times, links and next-page marks stay whole", async () => {
  const same = {
    roomId: "44444444-4444-4444-8444-444444444444",
    nextCursor: "1766688900000123",
    at: "2026-12-25T10:30:00.000Z",
    text: "Due 2026-12-25 10:30, order 44444444-4444-4444-8444-444444444444",
    count: 9812345670,
    list: [null, true],
  };
  assert.deepEqual(await clean(same), same);
});

await test("a text is known to hold something hidden, so it is not saved back", async () => {
  assert.equal(await hidesNothing("Ask @riya.k", codeOf), false);
  assert.equal(await hidesNothing("Ask @bhupesh", codeOf), true);
});
