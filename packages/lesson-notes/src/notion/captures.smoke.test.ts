/**
 * Local-only check over real Notion clipboard captures. The captures are the
 * owner's course content and never enter the repository; set
 * NOTION_CAPTURES_DIR to the folder that holds `<name>.blocks.json` files to
 * run it. Without it, the test is skipped.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lessonNoteDocSchema, type NoteBlock } from "@veolms/contracts";
import { fromNotionBlocks } from "./fromNotionBlocks.ts";
import { resolveNoteImages } from "./resolveNoteImages.ts";
import { fromDoc } from "../tiptap/fromDoc.ts";
import { toDoc } from "../tiptap/toDoc.ts";

const dir = process.env.NOTION_CAPTURES_DIR;

/** What each capture is expected to lose. node01-0 has one top-level entry Notion sent without its subtree. */
const EXPECTED_LOST: Record<string, { kind: string; count: number }[]> = {
  "node01-0": [{ kind: "missing block", count: 1 }],
  "node01-1": [],
  "node01-section": [{ kind: "missing block", count: 3 }],
};

function countColumns(blocks: NoteBlock[]): number {
  let count = 0;
  for (const block of blocks) {
    if (block.type === "columns") {
      count += 1;
      for (const column of block.columns)
        count += countColumns(column.children);
    }
    if ("children" in block && block.children)
      count += countColumns(block.children);
    if (
      block.type === "bulletList" ||
      block.type === "orderedList" ||
      block.type === "todoList"
    ) {
      for (const item of block.items)
        count += countColumns(item.children ?? []);
    }
  }
  return count;
}

function countColumnLists(payload: {
  blocks: {
    blockSubtree?: {
      block: Record<string, { value: { type: string; content?: string[] } }>;
    };
  }[];
}): number {
  let count = 0;
  for (const entry of payload.blocks) {
    for (const record of Object.values(entry.blockSubtree?.block ?? {})) {
      const n = record.value.content?.length ?? 0;
      if (record.value.type === "column_list" && n >= 2 && n <= 5) count += 1;
    }
  }
  return count;
}

for (const name of Object.keys(EXPECTED_LOST)) {
  const file = dir ? join(dir, `${name}.blocks.json`) : "";
  test(
    `real capture ${name} imports`,
    { skip: !dir || !existsSync(file) },
    (t) => {
      const payload = JSON.parse(readFileSync(file, "utf8"));
      const result = fromNotionBlocks(payload);
      t.diagnostic(
        `blocks=${result.blockCount} top=${result.doc.blocks.length} images=${result.images.length} lost=${JSON.stringify(result.lost)}`,
      );
      assert.deepEqual(result.lost, EXPECTED_LOST[name]);
      assert.equal(countColumns(result.doc.blocks), countColumnLists(payload));

      const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
      const resolved = resolveNoteImages(
        result.doc,
        new Map(result.images.map((image) => [image.placeholderId, { svg }])),
      );
      const parsed = lessonNoteDocSchema.safeParse(resolved);
      assert.equal(
        parsed.success,
        true,
        JSON.stringify(parsed.error?.issues.slice(0, 3)),
      );
      // The editor's JSON gives the same note back, less the blank lines
      // at its very end, which the editor keeps for the cursor.
      const blocks = [...resolved.blocks];
      while (
        blocks.at(-1)?.type === "paragraph" &&
        !(blocks.at(-1) as { content: unknown[] }).content.length
      ) {
        blocks.pop();
      }
      assert.deepEqual(toDoc(fromDoc(resolved)), { ...resolved, blocks });
    },
  );
}
