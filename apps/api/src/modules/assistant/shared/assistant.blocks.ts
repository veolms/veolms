import {
  ASSISTANT_LIMITS,
  type AssistantReplyBlock,
  type AssistantReplyOp,
} from "@veolms/contracts";

/**
 * A reply's blocks (words, plan, tool steps, thinking, pictures) and the
 * live changes the agent sends: words appended to a block, or a block put
 * (added, or replaced by id). Pure functions: the service stores the result.
 */

function capText(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max);
}

function totalText(blocks: readonly AssistantReplyBlock[]): number {
  let total = 0;
  for (const block of blocks)
    if (block.type === "text") total += block.text.length;
  return total;
}

/**
 * Keeps a reply inside its limits: when there are too many blocks, the
 * oldest finished tool steps go first (the words, plan and pictures stay).
 */
function trimBlocks(blocks: AssistantReplyBlock[]): AssistantReplyBlock[] {
  let extra = blocks.length - ASSISTANT_LIMITS.replyBlocks;
  if (extra <= 0) return blocks;
  const kept: AssistantReplyBlock[] = [];
  for (const block of blocks) {
    if (
      extra > 0 &&
      ((block.type === "tool" && block.state !== "running") ||
        (block.type === "thinking" && block.endedAt !== null))
    ) {
      extra -= 1;
      continue;
    }
    kept.push(block);
  }
  return kept.slice(-ASSISTANT_LIMITS.replyBlocks);
}

/** The blocks after the agent's changes, in order. */
export function applyReplyOps(
  blocks: readonly AssistantReplyBlock[],
  ops: readonly AssistantReplyOp[],
): AssistantReplyBlock[] {
  const next = [...blocks];
  const indexOf = new Map(next.map((block, index) => [block.id, index]));
  for (const op of ops) {
    if (op.op === "put") {
      const at = indexOf.get(op.block.id);
      if (at === undefined) {
        indexOf.set(op.block.id, next.length);
        next.push(op.block);
      } else {
        next[at] = op.block;
      }
      continue;
    }
    // Words added to a text or thinking block (a new text block if unknown).
    const at = indexOf.get(op.id);
    const block = at === undefined ? undefined : next[at];
    if (!block) {
      indexOf.set(op.id, next.length);
      next.push({
        id: op.id,
        type: "text",
        text: capText(op.text, ASSISTANT_LIMITS.replyChars),
      });
      continue;
    }
    if (block.type === "text") {
      const room = Math.max(
        0,
        ASSISTANT_LIMITS.replyTextChars - totalText(next),
      );
      const add = op.text.slice(0, room);
      next[at!] = {
        ...block,
        text: capText(block.text + add, ASSISTANT_LIMITS.replyChars),
      };
    } else if (block.type === "thinking") {
      next[at!] = {
        ...block,
        text: capText(block.text + op.text, ASSISTANT_LIMITS.thinkingChars),
      };
    }
  }
  return trimBlocks(next);
}

/** The reply's words, as one Markdown text (chat message, push, search). */
export function replyTextOf(blocks: readonly AssistantReplyBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === "text" && block.text.trim())
      parts.push(block.text.trim());
    if (block.type === "question") parts.push(`**Question:** ${block.text}`);
    if (block.type === "notice") parts.push(`_${block.text}_`);
  }
  return parts.join("\n\n");
}

/** What Claude is doing right now, for the chat list ("Ran pnpm test"). */
export function currentActivityOf(
  blocks: readonly AssistantReplyBlock[],
): string | null {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i]!;
    if (block.type === "tool" && block.state === "running") return block.title;
    if (block.type === "thinking" && block.endedAt === null) return "Thinking";
  }
  return null;
}
