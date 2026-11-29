import type {
  ImportNotionImageResponse,
  LessonNoteDoc,
} from "@veolms/contracts";
import {
  fromNotionBlocks,
  notionPasteReport,
  resolveNoteImages,
  type NotionImage,
  type NotionImportResult,
  type ResolvedNoteImage,
} from "@veolms/lesson-notes";

/** The clipboard type Notion writes its full block data under. */
export const NOTION_BLOCKS_TYPE = "text/_notion-blocks-v3-production";

/** How many pictures are fetched at once. */
const PICTURES_AT_ONCE = 4;

export const NOTION_UNREADABLE_MESSAGE =
  "Pasted as plain content: Notion's block data could not be read.";

/**
 * Notion's block data larger than this is not read: reading it holds up
 * the page while the paste event runs. A long lesson page is well under.
 */
export const NOTION_PASTE_MAX_LENGTH = 8 * 1024 * 1024;

export const NOTION_TOO_LARGE_MESSAGE =
  "This Notion paste is too large to bring in at once (over 8 MB). Copy the page in smaller parts and paste each.";

export type NotionPaste =
  | { kind: "none" }
  | { kind: "unreadable" }
  | { kind: "too-large" }
  | { kind: "notion"; result: NotionImportResult };

/**
 * Whether a paste carries Notion's block data, and what it holds. Read at
 * once (the clipboard is only there during the event); `unreadable` lets
 * the editor's normal paste run instead.
 */
export function readNotionPaste(clipboard: DataTransfer | null): NotionPaste {
  const text = clipboard?.getData(NOTION_BLOCKS_TYPE) ?? "";
  if (!text) return { kind: "none" };
  if (text.length > NOTION_PASTE_MAX_LENGTH) return { kind: "too-large" };
  try {
    const result = fromNotionBlocks(JSON.parse(text));
    return result.doc.blocks.length
      ? { kind: "notion", result }
      : { kind: "unreadable" };
  } catch {
    return { kind: "unreadable" };
  }
}

/**
 * Fetches the paste's pictures through the server, a few at a time, and
 * puts each into the document; a picture that cannot be fetched becomes a
 * line asking to add it again. Resolves with the finished document and
 * the report for the owner, or rejects with the signal's reason once it is
 * aborted (no new picture is asked for after that).
 */
export async function finishNotionPaste(
  result: NotionImportResult,
  importImage: (
    image: NotionImage,
    signal: AbortSignal,
  ) => Promise<ImportNotionImageResponse>,
  onProgress: (finished: number, total: number) => void,
  signal: AbortSignal,
): Promise<{ doc: LessonNoteDoc; report: string }> {
  const { images } = result;
  const resolved = new Map<string, ResolvedNoteImage>();
  let next = 0;
  let finished = 0;
  let added = 0;

  const worker = async () => {
    while (next < images.length && !signal.aborted) {
      const image = images[next]!;
      next += 1;
      try {
        const answer = await importImage(image, signal);
        resolved.set(
          image.placeholderId,
          answer.kind === "svg"
            ? { svg: answer.svg }
            : { mediaId: answer.mediaId },
        );
        added += 1;
      } catch {
        resolved.set(image.placeholderId, null);
      }
      finished += 1;
      if (!signal.aborted) onProgress(finished, images.length);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PICTURES_AT_ONCE, images.length) }, worker),
  );
  signal.throwIfAborted();

  return {
    doc: resolveNoteImages(result.doc, resolved),
    report: notionPasteReport({
      blockCount: result.blockCount,
      picturesAdded: added,
      picturesFailed: images.length - added,
      lost: result.lost,
    }),
  };
}
