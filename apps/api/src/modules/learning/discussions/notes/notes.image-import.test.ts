/**
 * A learner's paste from Notion brings its pictures into a note: SVG comes
 * back as text (it stays inside the note's document), any other picture is
 * stored as the learner's own upload and answered with it. The checks on
 * Notion's side (hosts, redirects, size) are `importNotionImage`'s, tested
 * in lesson-notes.image-import.test.ts. All with a stub fetch, never the
 * network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { LearningThreadAttachmentSummary } from "@veolms/contracts";

import { AppError } from "../../../../lib/errors.ts";
import type { StoredNotionImage } from "../../../courses/index.ts";
import { importLearnerNoteImage } from "./notes.image-import.ts";

const BLOCK = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const ICON = "https://www.notion.so/icons/compass_blue.svg";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);
const ATTACHMENT: LearningThreadAttachmentSummary = {
  id: "6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6",
  kind: "image",
  fileName: "notion-1c2d3e4f.png",
  fileUrl: "/v1/discussion-uploads/6f1c2a0e-3b4d-4c5e-9f60-718293a4b5c6.png",
  mimeType: "image/png",
  fileSize: PNG_BYTES.length,
  width: null,
  height: null,
};

/** Notion answering every address with one response; `calls` records them. */
function stubFetch(
  status: number,
  contentType: string,
  body: ConstructorParameters<typeof Response>[0],
  calls: string[] = [],
): typeof fetch {
  return (async (input: string | URL | Request) => {
    calls.push(String(input));
    return new Response(body, {
      status,
      headers: { "content-type": contentType },
    });
  }) as typeof fetch;
}

void test("a PNG from Notion is stored as the learner's upload and answered with it", async () => {
  const stored: StoredNotionImage[] = [];
  const answer = await importLearnerNoteImage(
    {
      blockId: BLOCK,
      source: "attachment:cb1e59f1-7d3a-40b6-b3af-732fa85e7f80:leaves.png",
    },
    {
      fetch: stubFetch(200, "image/png", PNG_BYTES),
      storeAttachment: async (image) => (stored.push(image), ATTACHMENT),
    },
  );
  assert.deepEqual(answer, {
    kind: "media",
    mediaId: ATTACHMENT.id,
    attachment: ATTACHMENT,
  });
  assert.equal(stored[0]?.contentType, "image/png");
});

void test("an SVG from Notion is answered as text and nothing is stored", async () => {
  const stored: unknown[] = [];
  const answer = await importLearnerNoteImage(
    { blockId: BLOCK, source: ICON },
    {
      fetch: stubFetch(200, "image/svg+xml", SVG),
      storeAttachment: async (i) => (stored.push(i), ATTACHMENT),
    },
  );
  assert.deepEqual(answer, { kind: "svg", svg: SVG });
  assert.equal(stored.length, 0);
});

void test("a source that is not Notion's is refused before anything is fetched or stored", async () => {
  const calls: string[] = [];
  const stored: unknown[] = [];
  await assert.rejects(
    importLearnerNoteImage(
      { blockId: BLOCK, source: "https://evil.example/x.png" },
      {
        fetch: stubFetch(200, "image/png", PNG_BYTES, calls),
        storeAttachment: async (i) => (stored.push(i), ATTACHMENT),
      },
    ),
    (error: unknown) => {
      assert.ok(error instanceof AppError, String(error));
      assert.equal(error.statusCode, 400);
      assert.equal(error.code, "NOTION_IMAGE_SOURCE_INVALID");
      return true;
    },
  );
  assert.deepEqual(calls, []);
  assert.deepEqual(stored, []);
});
