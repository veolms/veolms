import assert from "node:assert/strict";
import { test } from "node:test";

import { mergeEmailEvents, type EmailEvent } from "./email-events.ts";

const at = (second: number) => new Date(Date.UTC(2026, 11, 23, 10, 0, second));
const ref = { recipientId: "a" };

await test("everything about one person is one change, at the first time", () => {
  const events: EmailEvent[] = [
    { kind: "click", ref, at: at(9) },
    { kind: "open", ref, at: at(5) },
    { kind: "open", ref, at: at(3) },
    { kind: "delivered", ref, at: at(1) },
    { kind: "open", ref: { recipientId: "b" }, at: at(7) },
  ];
  const [first, second, ...more] = mergeEmailEvents(events);
  assert.equal(more.length, 0);
  assert.deepEqual(
    [first!.opened_at, first!.clicked_at, first!.delivered_at],
    [at(3), at(9), at(1)],
  );
  assert.equal(second!.id, "b");
});

await test("a hard bounce wins over a soft one", () => {
  const bounce = (hard: boolean, detail: string): EmailEvent => ({
    kind: "bounce",
    ref,
    at: at(1),
    hard,
    address: "asha@example.com",
    detail,
  });
  for (const events of [
    [bounce(true, "gone"), bounce(false, "full")],
    [bounce(false, "full"), bounce(true, "gone")],
  ]) {
    const [change] = mergeEmailEvents(events);
    assert.deepEqual([change!.bounce_type, change!.detail], ["hard", "gone"]);
  }
});

await test("links without a recipient id count through the person", () => {
  const old: EmailEvent = {
    kind: "click",
    ref: { emailId: "e", userId: "u" },
    at: at(1),
  };
  assert.deepEqual(mergeEmailEvents([old]), []);
  assert.equal(mergeEmailEvents([old], new Map([["e:u", "a"]]))[0]!.id, "a");
});
