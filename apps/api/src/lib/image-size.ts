export interface ImageSize {
  width: number;
  height: number;
}

/**
 * How much of a file is nearly always enough to find its size. A PNG and a
 * WebP say it in their first bytes; a JPEG says it after its metadata, which
 * can hold a colour profile and a preview picture.
 */
export const IMAGE_SIZE_HEAD_BYTES = 512 * 1024;

/**
 * The width and height a PNG, JPEG or WebP file declares, from its first
 * bytes; null when they cannot be read.
 */
export function readImageSize(
  bytes: Uint8Array,
  contentType: "image/png" | "image/jpeg" | "image/webp",
): ImageSize | null {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (contentType === "image/png") return readPngSize(data);
  if (contentType === "image/webp") return readWebpSize(data);
  return readJpegSize(data);
}

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

/** From the IHDR chunk. */
function readPngSize(data: Buffer): ImageSize | null {
  if (
    data.length < 24 ||
    !data.subarray(0, 8).equals(PNG_SIGNATURE) ||
    data.readUInt32BE(12) !== 0x49484452
  ) {
    return null;
  }
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

/** From the first frame header. */
function readJpegSize(data: Buffer): ImageSize | null {
  if (data[0] !== 0xff || data[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < data.length) {
    if (data[offset] !== 0xff) return null;
    const marker = data[offset + 1]!;
    // Extra 0xff bytes may stand before a marker.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    const length = data.readUInt16BE(offset + 2);
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) {
      return {
        height: data.readUInt16BE(offset + 5),
        width: data.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  return null;
}

/** From the first chunk: extended (VP8X), lossy (VP8) or lossless (VP8L). */
function readWebpSize(data: Buffer): ImageSize | null {
  if (
    data.length < 25 ||
    data.toString("latin1", 0, 4) !== "RIFF" ||
    data.toString("latin1", 8, 12) !== "WEBP"
  ) {
    return null;
  }
  const chunk = data.toString("latin1", 12, 16);
  if (chunk === "VP8L") {
    if (data[20] !== 0x2f) return null;
    const bits = data.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
    };
  }
  // A VP8L picture of one colour can end before these do.
  if (data.length < 30) return null;
  if (chunk === "VP8X") {
    return {
      width: data.readUIntLE(24, 3) + 1,
      height: data.readUIntLE(27, 3) + 1,
    };
  }
  if (chunk === "VP8 ") {
    // A key frame's start code comes before its size.
    if (data.readUIntBE(23, 3) !== 0x9d012a) return null;
    return {
      width: data.readUInt16LE(26) & 0x3fff,
      height: data.readUInt16LE(28) & 0x3fff,
    };
  }
  return null;
}
