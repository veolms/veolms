/**
 * Builds small clipboard payloads in the shape Notion writes to
 * `text/_notion-blocks-v3-production`, so tests read like the page they
 * describe. Every text here is made up; no real Notion content.
 */

export const SPACE_ID = "0b6f3c2e-1d4a-4e5b-8c7d-9e0f1a2b3c4d";

export interface FakeBlock {
  type: string;
  id?: string;
  properties?: Record<string, unknown>;
  format?: Record<string, unknown>;
  children?: FakeBlock[];
  alive?: boolean;
}

let counter = 0;

/** A fresh, valid-looking uuid; deterministic within one test run. */
export function fakeId(): string {
  counter += 1;
  const tail = counter.toString(16).padStart(12, "0");
  return `5a1e0000-0000-4000-8000-${tail}`;
}

function flatten(
  block: FakeBlock,
  parentId: string,
  out: Record<string, { value: Record<string, unknown> }>,
): string {
  const id = block.id ?? fakeId();
  const childIds = (block.children ?? []).map((child) =>
    flatten(child, id, out),
  );
  const value: Record<string, unknown> = {
    id,
    version: 1,
    type: block.type,
    parent_id: parentId,
    parent_table: "block",
    alive: block.alive ?? true,
    space_id: SPACE_ID,
  };
  if (block.properties) value.properties = block.properties;
  if (block.format) value.format = block.format;
  if (childIds.length > 0) value.content = childIds;
  out[id] = { value };
  return id;
}

/** A top-level entry without `blockSubtree`, as Notion writes for a sub-page link. */
export interface MissingEntry {
  missing: true;
  id?: string;
}

export function notionPayload(roots: (FakeBlock | MissingEntry)[]) {
  const pageId = fakeId();
  return {
    action: "copy",
    wasContiguousSelection: true,
    blocks: roots.map((root) => {
      if ("missing" in root) return { blockId: root.id ?? fakeId() };
      const block: Record<string, { value: Record<string, unknown> }> = {};
      const blockId = flatten(root, pageId, block);
      return { blockId, blockSubtree: { __version__: 3, block } };
    }),
  };
}

/** Rich text the way Notion stores it: `[text]` or `[text, marks]`. */
export function title(
  ...segments: (string | [string, unknown[][]])[]
): unknown[][] {
  return segments.map((segment) =>
    typeof segment === "string" ? [segment] : segment,
  );
}
