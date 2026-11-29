import type {
  LessonNoteDoc,
  NoteBlock,
  NoteCalloutIcon,
  NoteImageBlock,
} from "@veolms/contracts";
import { PENDING_IMAGE_PREFIX } from "./fromNotionBlocks.ts";

/** What became of one imported picture: a stored raster image, SVG text, or nothing. */
export type ResolvedNoteImage = { mediaId: string } | { svg: string } | null;

/** The placeholder id in a `pending:<placeholderId>` marker, or null for any other value. */
export function pendingPlaceholderId(value: string | undefined): string | null {
  return value?.startsWith(PENDING_IMAGE_PREFIX)
    ? value.slice(PENDING_IMAGE_PREFIX.length)
    : null;
}

function resolveImage(
  block: NoteImageBlock,
  resolved: ReadonlyMap<string, ResolvedNoteImage>,
): NoteBlock {
  const placeholderId = pendingPlaceholderId(block.mediaId);
  if (placeholderId === null) return block;
  const result = resolved.get(placeholderId) ?? null;
  const { mediaId: _pending, svg: _svg, ...rest } = block;
  if (result && "mediaId" in result)
    return { ...rest, mediaId: result.mediaId };
  if (result && "svg" in result) return { ...rest, svg: result.svg };
  const alt = block.alt.trim();
  return {
    type: "paragraph",
    content: [
      {
        type: "text",
        text: alt ? `Re-add this image: ${alt}` : "Re-add this image",
      },
    ],
  };
}

function resolveIcon(
  icon: NoteCalloutIcon,
  resolved: ReadonlyMap<string, ResolvedNoteImage>,
): NoteCalloutIcon {
  if (icon === null || typeof icon === "string") return icon;
  const placeholderId = pendingPlaceholderId(icon.svg);
  if (placeholderId === null) return icon;
  const result = resolved.get(placeholderId) ?? null;
  // An icon is shown small and inline; only SVG is kept. A raster icon is dropped.
  return result && "svg" in result ? { svg: result.svg } : null;
}

function resolveBlocks(
  blocks: NoteBlock[],
  resolved: ReadonlyMap<string, ResolvedNoteImage>,
): NoteBlock[] {
  return blocks.map((block) => resolveBlock(block, resolved));
}

function resolveBlock(
  block: NoteBlock,
  resolved: ReadonlyMap<string, ResolvedNoteImage>,
): NoteBlock {
  switch (block.type) {
    case "image":
      return resolveImage(block, resolved);
    case "callout":
      return {
        ...block,
        icon: resolveIcon(block.icon, resolved),
        children: resolveBlocks(block.children, resolved),
      };
    case "toggle":
      return { ...block, children: resolveBlocks(block.children, resolved) };
    case "heading":
    case "quote":
      return block.children
        ? { ...block, children: resolveBlocks(block.children, resolved) }
        : block;
    case "columns":
      return {
        ...block,
        columns: block.columns.map((column) => ({
          ...column,
          children: resolveBlocks(column.children, resolved),
        })),
      };
    case "bulletList":
    case "orderedList":
    case "todoList":
      return {
        ...block,
        items: block.items.map((item) =>
          item.children
            ? { ...item, children: resolveBlocks(item.children, resolved) }
            : item,
        ),
      };
    default:
      return block;
  }
}

/**
 * Replaces every `pending:<placeholderId>` picture from `fromNotionBlocks`
 * with what the import gave: `{ mediaId }` or `{ svg }`. A picture that could
 * not be imported (null or absent from the map) becomes a paragraph
 * "Re-add this image: <alt>"; a callout icon becomes no icon.
 */
export function resolveNoteImages(
  doc: LessonNoteDoc,
  resolved: ReadonlyMap<string, ResolvedNoteImage>,
): LessonNoteDoc {
  return { ...doc, blocks: resolveBlocks(doc.blocks, resolved) };
}
