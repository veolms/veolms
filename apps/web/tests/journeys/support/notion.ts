/**
 * Notion and the CDN, as the personal-notes journeys meet them. Played by
 * the test, so nothing reaches the internet:
 *
 * - Notion's clipboard: `notionPayload` builds a small, made-up
 *   `text/_notion-blocks-v3-production` payload (the shape a copy from
 *   Notion carries, as in `18-lesson-notes.spec.ts`), and `pasteFromNotion`
 *   lands it in a text box as a paste event.
 * - Notion's pictures: the API's learner import route is answered here
 *   (`answerNoteImageImports`).
 * - The CDN: the stand-in serves only videos, so the learner's uploaded
 *   pictures are answered here with a 1×1 PNG (`serveUploadedPictures`).
 */
import type { Page } from "@playwright/test";

import { WEB_URL } from "./ports";

const SPACE_ID = "0b6f3c2e-1d4a-4e5b-8c7d-9e0f1a2b3c4d";
const PAGE_ID = "5a1e0000-0000-4000-8000-00000000ffff";

/** A 1×1 transparent PNG. */
const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** One block of a Notion copy, with the blocks under it. */
export interface NotionBlock {
  type: string;
  id: string;
  properties?: Record<string, unknown>;
  format?: Record<string, unknown>;
  children?: NotionBlock[];
}

let blockCounter = 0;

/** A Notion block; its id is made up unless one is given. */
export function notionBlock(
  type: string,
  fields: Omit<NotionBlock, "type" | "id"> & { id?: string } = {},
): NotionBlock {
  blockCounter += 1;
  const id =
    fields.id ??
    `5a1e0000-0000-4000-9000-${String(blockCounter).padStart(12, "0")}`;
  return { type, ...fields, id };
}

/** Notion's rich text: plain strings, or `[text, marks]` pairs. */
export const richText = (...segments: (string | [string, unknown[][]])[]) =>
  segments.map((segment) =>
    typeof segment === "string" ? [segment] : segment,
  );

/** Notion's `blocks` payload: each selected block with its subtree. */
export function notionPayload(roots: NotionBlock[]) {
  return {
    action: "copy",
    wasContiguousSelection: true,
    blocks: roots.map((root) => {
      const records: Record<string, { value: Record<string, unknown> }> = {};
      const add = (entry: NotionBlock, parentId: string) => {
        records[entry.id] = {
          value: {
            id: entry.id,
            version: 1,
            type: entry.type,
            parent_id: parentId,
            parent_table: "block",
            alive: true,
            space_id: SPACE_ID,
            ...(entry.properties ? { properties: entry.properties } : {}),
            ...(entry.format ? { format: entry.format } : {}),
            ...(entry.children?.length
              ? { content: entry.children.map((child) => child.id) }
              : {}),
          },
        };
        for (const child of entry.children ?? []) add(child, entry.id);
      };
      add(root, PAGE_ID);
      return {
        blockId: root.id,
        blockSubtree: { __version__: 3, block: records },
      };
    }),
  };
}

/** Notion's copy lands in the text box named `textboxName`: a paste event with its block data. */
export async function pasteFromNotion(
  page: Page,
  textboxName: string,
  payload: unknown,
) {
  const textbox = page.getByRole("textbox", { name: textboxName });
  await textbox.click();
  await textbox.evaluate((editor, json) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/_notion-blocks-v3-production", json);
    editor.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, JSON.stringify(payload));
}

/**
 * The learner's picture import (`POST /v1/notes/import-image`), answered
 * here in the API's envelope: `answers` maps a Notion block id to the
 * route's `data` (`{ kind: "svg", svg }` or `{ kind: "media", mediaId,
 * attachment }`). A block with no answer is refused as Notion's picture
 * being out of reach. Returns the block ids asked for, as they are asked.
 */
export async function answerNoteImageImports(
  page: Page,
  answers: Record<string, unknown>,
): Promise<string[]> {
  const asked: string[] = [];
  await page.route("**/v1/notes/import-image", async (route) => {
    const request = route.request();
    const cors = {
      "Access-Control-Allow-Origin": WEB_URL,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        request.headers()["access-control-request-headers"] ?? "*",
    };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const { blockId } = (request.postDataJSON() ?? {}) as { blockId?: string };
    asked.push(blockId ?? "");
    const answer = blockId === undefined ? undefined : answers[blockId];
    await route.fulfill(
      answer === undefined
        ? {
            status: 422,
            headers: { ...cors, "Content-Type": "application/json" },
            body: JSON.stringify({
              success: false,
              statusCode: 422,
              error: {
                code: "NOTION_IMAGE_UNAVAILABLE",
                message: "The test has no answer for this picture.",
              },
            }),
          }
        : {
            status: 200,
            headers: { ...cors, "Content-Type": "application/json" },
            body: JSON.stringify({ success: true, data: answer }),
          },
    );
  });
  return asked;
}

/**
 * The learner's uploaded pictures, as the CDN would serve them: every one
 * is a 1×1 PNG (the stand-in CDN serves only videos).
 */
export async function serveUploadedPictures(page: Page) {
  await page.route("**/protected/discussion-uploads/**", (route) =>
    route.fulfill({
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Access-Control-Allow-Origin": WEB_URL,
      },
      body: ONE_PIXEL_PNG,
    }),
  );
}
