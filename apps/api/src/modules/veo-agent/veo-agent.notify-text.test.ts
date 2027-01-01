import assert from "node:assert/strict";
import { test } from "node:test";

import { ticketFinishedText } from "./veo-agent.notify-text.ts";

const ticket = { number: 7, title: "Video stops" };

void test("a resolved problem uses the first name and asks to check", () => {
  assert.equal(
    ticketFinishedText(
      { ...ticket, kind: "problem", category: "video" },
      "Ann Archer",
      "L",
    ),
    'Hi Ann, your support ticket #7 "Video stops" is resolved. Could you please check it? If something is still not right, reply on the ticket and it opens again: L',
  );
});

void test("planned feedback, without a name, says idea only for ideas", () => {
  assert.equal(
    ticketFinishedText(
      { ...ticket, kind: "feedback", category: "idea" },
      "  ",
      "L",
    ),
    'Hi, good news: your idea "Video stops" is now planned. Thank you for sharing it: L',
  );
  assert.match(
    ticketFinishedText(
      { ...ticket, kind: "feedback", category: "content" },
      null,
      "L",
    ),
    /your feedback "Video stops"/u,
  );
});
