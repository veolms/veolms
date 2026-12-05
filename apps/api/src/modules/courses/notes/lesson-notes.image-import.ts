/**
 * Fetches a picture from Notion for an owner's paste (the import-image
 * route). Notion's clipboard names pictures by an `attachment:` id that no
 * browser can load; a server can fetch them through Notion's image address
 * when the page is shared to the web.
 *
 * This must not be a way to reach other hosts. The client names a picture,
 * never an address: the address is built here from one of three source
 * forms (`notionImageSourceKind`), redirects are followed by hand (at most
 * 3) and only to Notion's hosts over https, and only a picture of at most
 * 10 MB is read, within 10 seconds in all.
 *
 * SVG comes back as text, for the note to hold (SVG is never stored as
 * media: served from our domain it could run script). Any other picture is
 * handed to `storeImage`, which keeps it as protected media.
 */
import {
  isNoteSvg,
  NOTE_SVG_MAX_LENGTH,
  NOTION_IMAGE_HOSTS,
  notionImageSourceKind,
  type ImportNotionImageRequest,
  type ImportNotionImageResponse,
} from "@veolms/contracts";

import { AppError } from "../../../lib/errors.ts";
import { cleanNoteSvg } from "../../../lib/note-svg-clean.ts";

export const NOTION_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const NOTION_IMAGE_TIMEOUT_MS = 10_000;
export const NOTION_IMAGE_MAX_REDIRECTS = 3;

const NOTION_IMAGE_ENDPOINT = "https://www.notion.so/image/";
/**
 * Who is asking. Notion's edge answers 403 to a request that does not say
 * what it is (Node's default), and serves the picture to one that names
 * itself. This names us truthfully; it does not pretend to be a browser.
 */
export const NOTION_IMAGE_USER_AGENT = "VeoLMS-notes-importer/1.0";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** A raster picture to keep as protected media. */
export interface StoredNotionImage {
  bytes: Buffer;
  /** One of image/png, image/jpeg, image/gif, image/webp, read from the bytes. */
  contentType: string;
  filename: string;
}

export interface NotionImageImportDeps {
  fetch: typeof fetch;
  storeImage: (image: StoredNotionImage) => Promise<{ mediaId: string }>;
}

function unavailable(message = "Notion did not give this picture.") {
  return new AppError(422, "NOTION_IMAGE_UNAVAILABLE", message);
}
function notSupported(message: string) {
  return new AppError(422, "NOTION_IMAGE_NOT_SUPPORTED", message);
}
function tooLarge(message: string) {
  return new AppError(422, "NOTION_IMAGE_TOO_LARGE", message);
}

/**
 * The address a picture is fetched from. An icon is fetched where it is;
 * a file, and a picture already on Notion's hosts, through Notion's image
 * address. Anything else is refused (400 `NOTION_IMAGE_SOURCE_INVALID`).
 */
export function notionImageAddress(
  request: Pick<ImportNotionImageRequest, "blockId" | "spaceId" | "source">,
): string {
  const kind = notionImageSourceKind(request.source);
  if (kind === null) {
    throw new AppError(
      400,
      "NOTION_IMAGE_SOURCE_INVALID",
      "Only pictures uploaded to Notion, and Notion's own icons, can be imported.",
    );
  }
  if (kind === "icon") return request.source;
  const query = new URLSearchParams({ table: "block", id: request.blockId });
  if (request.spaceId) query.set("spaceId", request.spaceId);
  query.set("cache", "v2");
  return `${NOTION_IMAGE_ENDPOINT}${encodeURIComponent(request.source)}?${query}`;
}

/** An address a redirect may lead to: https on Notion's hosts, nothing else. */
function isAllowedHop(url: URL): boolean {
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    (NOTION_IMAGE_HOSTS as readonly string[]).includes(url.hostname)
  );
}

/** The picture type the bytes start with, whatever the header said. */
function rasterTypeOf(bytes: Buffer): { type: string; ext: string } | null {
  const starts = (...signature: number[]) =>
    signature.every((byte, index) => bytes[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return { type: "image/png", ext: "png" };
  }
  if (starts(0xff, 0xd8, 0xff)) return { type: "image/jpeg", ext: "jpg" };
  if (starts(0x47, 0x49, 0x46, 0x38)) return { type: "image/gif", ext: "gif" };
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return { type: "image/webp", ext: "webp" };
  }
  return null;
}

async function readCapped(response: Response): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > NOTION_IMAGE_MAX_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw tooLarge("Pictures can be up to 10 MB.");
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > NOTION_IMAGE_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge("Pictures can be up to 10 MB.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Fetches `address`, following at most 3 redirects to Notion's hosts. */
async function fetchFollowingNotion(
  fetchImpl: typeof fetch,
  address: string,
  signal: AbortSignal,
): Promise<Response> {
  let url = new URL(address);
  for (let hop = 0; ; hop += 1) {
    let response: Response;
    try {
      response = await fetchImpl(url.href, {
        redirect: "manual",
        signal,
        headers: {
          accept: "image/*",
          "user-agent": NOTION_IMAGE_USER_AGENT,
        },
      });
    } catch {
      throw unavailable();
    }
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    await response.body?.cancel().catch(() => undefined);
    const location = response.headers.get("location");
    if (!location || hop >= NOTION_IMAGE_MAX_REDIRECTS) throw unavailable();
    let next: URL;
    try {
      next = new URL(location, url);
    } catch {
      throw unavailable();
    }
    if (!isAllowedHop(next)) {
      throw unavailable(
        "Notion sent this picture somewhere we do not fetch from.",
      );
    }
    url = next;
  }
}

/**
 * Imports one picture: SVG as text (`{ kind: "svg" }`), any other picture
 * stored through `deps.storeImage` (`{ kind: "media" }`).
 */
export async function importNotionImage(
  request: Pick<ImportNotionImageRequest, "blockId" | "spaceId" | "source">,
  deps: NotionImageImportDeps,
): Promise<ImportNotionImageResponse> {
  const address = notionImageAddress(request);
  const signal = AbortSignal.timeout(NOTION_IMAGE_TIMEOUT_MS);

  let bytes: Buffer;
  let contentType: string;
  try {
    const response = await fetchFollowingNotion(deps.fetch, address, signal);
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw unavailable();
    }
    contentType =
      response.headers
        .get("content-type")
        ?.split(";", 1)[0]
        ?.trim()
        .toLowerCase() ?? "";
    if (!contentType.startsWith("image/")) {
      await response.body?.cancel().catch(() => undefined);
      throw notSupported("Notion did not answer with a picture.");
    }
    bytes = await readCapped(response);
  } catch (error) {
    if (error instanceof AppError) throw error;
    // The timeout, or the connection dropping while reading.
    throw unavailable();
  }

  if (contentType === "image/svg+xml") {
    const svg = new TextDecoder("utf-8").decode(bytes);
    if (svg.length > NOTE_SVG_MAX_LENGTH) {
      throw tooLarge("SVG pictures can be up to 150,000 characters.");
    }
    if (!isNoteSvg(svg)) throw notSupported("This is not an SVG picture.");
    // The editor holds the cleaned picture from the start.
    const clean = cleanNoteSvg(svg);
    if (clean === null) throw notSupported("This is not an SVG picture.");
    return { kind: "svg", svg: clean };
  }

  const raster = rasterTypeOf(bytes);
  if (!raster) {
    throw notSupported(
      "Only PNG, JPEG, GIF, WebP and SVG pictures can be imported.",
    );
  }
  const { mediaId } = await deps.storeImage({
    bytes,
    contentType: raster.type,
    filename: `notion-${request.blockId.slice(0, 8)}.${raster.ext}`,
  });
  return { kind: "media", mediaId };
}
