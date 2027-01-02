/**
 * Reads what a screenshot of the player shows, without a picture library:
 * a small PNG reader (8 bits a channel, RGB or RGBA, not interlaced, which
 * is what Chrome writes) and the share of the picture that is of the local
 * lesson's two ground colours. Pure; unit tests are in scripts/player-gate/png.test.ts.
 */
import zlib from "node:zlib";

export interface Picture {
  width: number;
  height: number;
  /** Channels per pixel: 3 (RGB) or 4 (RGBA). */
  channels: number;
  data: Uint8Array;
}

export function readPng(file: Uint8Array): Picture {
  const bytes = Buffer.from(file);
  if (bytes.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let width = 0;
  let height = 0;
  let channels = 0;
  const packed: Buffer[] = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const colour = body[9];
      channels = colour === 2 ? 3 : colour === 6 ? 4 : 0;
      if (body[8] !== 8 || channels === 0 || body[12] !== 0) {
        throw new Error("a kind of PNG this reader does not know");
      }
    } else if (type === "IDAT") packed.push(body);
    at += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(packed));
  const row = width * channels;
  const data = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const left = x >= channels ? (data[y * row + x - channels] ?? 0) : 0;
      const up = y > 0 ? (data[(y - 1) * row + x] ?? 0) : 0;
      const corner =
        y > 0 && x >= channels ? (data[(y - 1) * row + x - channels] ?? 0) : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const estimate = left + up - corner;
        const [a, b, c] = [left, up, corner].map((v) => Math.abs(estimate - v));
        predicted =
          (a ?? 0) <= (b ?? 0) && (a ?? 0) <= (c ?? 0)
            ? left
            : (b ?? 0) <= (c ?? 0)
              ? up
              : corner;
      }
      data[y * row + x] = ((raw[y * (row + 1) + 1 + x] ?? 0) + predicted) & 255;
    }
  }
  return { width, height, channels, data };
}

/** Shares of a picture, 0 to 1 each. */
export interface Shares {
  /** Clearly green: the ground of the local lesson's first picture. */
  green: number;
  /** Clearly blue: the ground of its second picture. */
  blue: number;
  /** Near black. */
  dark: number;
}

export function colourShares(picture: Picture): Shares {
  let green = 0;
  let blue = 0;
  let dark = 0;
  const pixels = picture.width * picture.height;
  for (let index = 0; index < pixels; index++) {
    const r = picture.data[index * picture.channels] ?? 0;
    const g = picture.data[index * picture.channels + 1] ?? 0;
    const b = picture.data[index * picture.channels + 2] ?? 0;
    if (g > r + 60 && g > b + 60) green += 1;
    else if (b > r + 60 && b > g + 60) blue += 1;
    else if (Math.max(r, g, b) < 40) dark += 1;
  }
  const share = (count: number) =>
    pixels ? Math.round((count / pixels) * 100) / 100 : 0;
  return { green: share(green), blue: share(blue), dark: share(dark) };
}

/** generate.mjs: the pattern's stretch repeats after this many seconds. */
export const PATTERN_REPEATS_S = 8;

/**
 * The lesson time the picture shows, in seconds within the pattern's
 * stretch of eight, read from where the small moving pattern stands on its
 * ground (generate.mjs: 480 of 1920 wide, at 180 a second from the left
 * edge, in the middle rows). `undefined` when the picture is not the local
 * lesson's: no ground, no pattern, or far more than a pattern.
 *
 * Good to about a quarter of a second on a screenshot 48 wide. A place
 * eight seconds further on looks the same.
 */
export function patternSeconds(picture: Picture): number | undefined {
  const { width, height, channels, data } = picture;
  // The pattern's rows are 405 to 675 of 1080; these lie well inside.
  const top = Math.floor((height * 11) / 27);
  const bottom = Math.floor((height * 16) / 27);
  // The ground is the colour most of these rows have; the pattern has
  // patches of both colours itself.
  const count = { green: 0, blue: 0 };
  const sumX = { green: 0, blue: 0 };
  let pixels = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * channels;
      const r = data[at] ?? 0;
      const g = data[at + 1] ?? 0;
      const b = data[at + 2] ?? 0;
      pixels += 1;
      const colour =
        g > r + 60 && g > b + 60
          ? "green"
          : b > r + 60 && b > g + 60
            ? "blue"
            : null;
      if (!colour) continue;
      count[colour] += 1;
      sumX[colour] += x + 0.5;
    }
  }
  const ground = count.green >= count.blue ? "green" : "blue";
  const other = pixels - count[ground];
  // Every pixel's x adds up to pixels * width / 2.
  const otherSumX = (pixels * width) / 2 - sumX[ground];
  const share = other / (pixels || 1);
  // The pattern is a quarter of the width.
  if (share < 0.1 || share > 0.45) return undefined;
  const seconds = ((otherSumX / other / width) * 1920 - 240) / 180;
  return (
    Math.round(Math.min(Math.max(seconds, 0), PATTERN_REPEATS_S) * 100) / 100
  );
}
