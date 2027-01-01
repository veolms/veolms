import assert from "node:assert/strict";
import test from "node:test";

import type { ChatMessage } from "@veolms/contracts";
import { VEO_AGENT_USER_ID } from "@veolms/database";

import { recentMessages, shorten, ticketLine } from "./veo-agent.context.ts";
import {
  buildInput,
  buildQuestions,
  understand,
} from "./veo-agent.decisions.ts";

const now = new Date("2026-12-30T10:00:00Z");
const said = (
  seq: number,
  body: string,
  more: { by?: string; at?: string; deleted?: boolean } = {},
) =>
  ({
    seq,
    body,
    attachments: [],
    deleted: more.deleted ?? false,
    sender: { id: more.by ?? "learner" },
    createdAt: more.at ?? "2026-12-30T09:00:00Z",
  }) as unknown as ChatMessage;

const ticket = {
  id: "a",
  number: 7,
  title: "Video stops",
  kind: "problem" as const,
  category: "video" as const,
  reopens: false,
};

void test("the last messages before these words are read, without details", () => {
  const lines = recentMessages(
    [
      said(1, "from last week", { at: "2026-12-20T09:00:00Z" }),
      said(2, "taken back", { deleted: true }),
      said(3, "my mail is asha@example.com"),
      said(4, "What happens?", { by: VEO_AGENT_USER_ID }),
      said(5, "part of the message itself"),
      said(6, "the message"),
    ],
    { before: 6, without: [5, 6], now },
  );
  assert.deepEqual(lines, [
    "Person: my mail is [EMAIL]",
    "Agent: What happens?",
  ]);
});

void test("no more than six messages are read, each cut short", () => {
  const lines = recentMessages(
    Array.from({ length: 10 }, (_, index) =>
      said(index + 1, `${index + 1} ${"word ".repeat(200)}`),
    ),
    { before: 11, without: [], now },
  );
  assert.equal(lines.length, 6);
  assert.match(lines[0]!, /^Person: 5 /);
  assert.ok(lines.every((line) => line.length < 340));
});

void test("a pasted log is read from its beginning and its end", () => {
  const log = `it crashes\n${"x".repeat(9_000)}\nError: the last line`;
  const [part] = buildInput({ sender: "learner", text: log });
  assert.ok(part!.text.length < 3_200);
  assert.match(part!.text, /it crashes/);
  assert.match(part!.text, /Error: the last line$/);
  assert.equal(shorten("short"), "short");
});

void test("their tickets are offered to pick from, and only a sure pick counts", () => {
  const { ticket: question } = buildQuestions({
    canMakeTasks: false,
    tickets: [ticket],
  });
  assert.ok(question?.type === "choice");
  assert.deepEqual(Object.keys(question.options), ["none", "T1"]);
  assert.equal("ticket" in buildQuestions({ canMakeTasks: false }), false);

  const pick = (sure: number) =>
    understand(
      {
        ticket: {
          type: "choice",
          choice: "T1",
          confidence: sure,
          probabilities: { T1: sure, none: 1 - sure },
        },
      },
      { canMakeTasks: false },
    ).ticket;
  assert.equal(pick(0.9), 0);
  assert.equal(pick(0.8), undefined);
});

void test("a ticket's title is read without details", () => {
  assert.match(
    ticketLine({ ...ticket, title: "call me on 98765 43210" }),
    /"call me on \[PHONE\]" \(video, still open\)/,
  );
});
