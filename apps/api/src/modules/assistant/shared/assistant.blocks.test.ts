import assert from "node:assert/strict";
import { test } from "node:test";

import { ASSISTANT_LIMITS, type AssistantReplyBlock } from "@veolms/contracts";

import {
  applyReplyOps,
  currentActivityOf,
  replyTextOf,
} from "./assistant.blocks.ts";

const T = "2026-12-09T10:00:00.000Z";

function tool(
  id: string,
  state: "running" | "done" | "failed",
): AssistantReplyBlock {
  return {
    id,
    type: "tool",
    tool: "Bash",
    title: `Ran ${id}`,
    detail: null,
    output: null,
    state,
    startedAt: T,
    endedAt: state === "running" ? null : T,
  };
}

await test("words stream into a text block, a new id starts one", () => {
  let blocks = applyReplyOps([], [{ op: "append", id: "t1", text: "Hel" }]);
  blocks = applyReplyOps(blocks, [{ op: "append", id: "t1", text: "lo" }]);
  assert.deepEqual(blocks, [{ id: "t1", type: "text", text: "Hello" }]);
});

await test("put adds a block or replaces the one with its id, in place", () => {
  let blocks = applyReplyOps(
    [],
    [
      { op: "put", block: tool("a", "running") },
      { op: "append", id: "t1", text: "after" },
    ],
  );
  blocks = applyReplyOps(blocks, [{ op: "put", block: tool("a", "done") }]);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]!.type, "tool");
  assert.equal((blocks[0] as { state: string }).state, "done");
});

await test("thinking takes appended words; tools ignore them", () => {
  const thinking: AssistantReplyBlock = {
    id: "th",
    type: "thinking",
    text: "a",
    startedAt: T,
    endedAt: null,
  };
  const blocks = applyReplyOps(
    [thinking, tool("x", "running")],
    [
      { op: "append", id: "th", text: "b" },
      { op: "append", id: "x", text: "ignored" },
    ],
  );
  assert.equal((blocks[0] as { text: string }).text, "ab");
  assert.equal(blocks[1]!.type, "tool");
});

await test("too many blocks: the oldest finished tool steps go first", () => {
  const many = Array.from({ length: ASSISTANT_LIMITS.replyBlocks }, (_, i) =>
    tool(`s${i}`, "done"),
  );
  const blocks = applyReplyOps(
    [{ id: "t", type: "text", text: "keep" }, ...many],
    [{ op: "put", block: tool("new", "running") }],
  );
  assert.equal(blocks.length, ASSISTANT_LIMITS.replyBlocks);
  assert.equal(blocks[0]!.id, "t");
  assert.equal(blocks.at(-1)!.id, "new");
  assert.ok(!blocks.some((b) => b.id === "s0"));
});

await test("a reply's words stop at the total limit", () => {
  const big = "x".repeat(ASSISTANT_LIMITS.replyChars);
  let blocks: AssistantReplyBlock[] = [];
  for (let i = 0; i < 5; i += 1) {
    blocks = applyReplyOps(blocks, [
      { op: "put", block: { id: `t${i}`, type: "text", text: "" } },
      { op: "append", id: `t${i}`, text: big },
    ]);
  }
  const total = blocks.reduce(
    (sum, b) => sum + (b.type === "text" ? b.text.length : 0),
    0,
  );
  assert.equal(total, ASSISTANT_LIMITS.replyTextChars);
});

await test("the message text and the live activity come from the blocks", () => {
  const blocks: AssistantReplyBlock[] = [
    { id: "t1", type: "text", text: "Looking at it. " },
    tool("pnpm test", "running"),
    { id: "q", type: "question", text: "Which branch?" },
  ];
  assert.equal(
    replyTextOf(blocks),
    "Looking at it.\n\n**Question:** Which branch?",
  );
  assert.equal(currentActivityOf(blocks), "Ran pnpm test");
  assert.equal(currentActivityOf([tool("done", "done")]), null);
});
