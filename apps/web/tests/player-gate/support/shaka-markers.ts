/**
 * Is the player library a page loaded the project's patched build?
 *
 * The patch is patches/shaka-player@5.2.7.patch (one changed line for each
 * fix in Shaka's compiled file; the two in the decryption share a line). The
 * unit test next to the player
 * (packages/video-player/src/engines/shaka/__tests__/shaka-patch.test.ts)
 * looks for the patch's literal text in node_modules. A web build minifies
 * that file again: local names change (`veoV` becomes one letter, `a.g.Zb()`
 * becomes `e.g.Zb()`), `9E4` becomes `9e4`. Property names are kept. So the
 * patterns below are built from property names and operators only.
 *
 * Each row has two patterns:
 *   `site`    the place the fix goes, patched or not. Missing: this is not
 *             the Shaka version the table was written for, so the row says
 *             "unknown" rather than "missing".
 *   `patched` the fix itself.
 *
 * A change to the patch file must change this table in the same commit.
 */

export interface ShakaPatchMarker {
  id: string;
  /** What the fix does, for the report. */
  what: string;
  site: RegExp;
  patched: RegExp;
}

const NAME = String.raw`[\w$]+`;

export const SHAKA_PATCH_MARKERS: ShakaPatchMarker[] = [
  {
    id: "hls-audio-head-start",
    what: "split muxed TS audio is placed by the segment's own head start (sound and picture in step on HLS)",
    // if (a.V != "HLS" || a.m || b != n.$ || !a.j.has(n.za)) ... then
    // Math.abs(ia) > .15 && (ba -= ia)
    site: new RegExp(
      String.raw`Math\.abs\(${NAME}\)>0?\.15&&\(${NAME}-=${NAME}\)`,
      "u",
    ),
    // veoV[0].pts != null && Math.abs(veoV[0].pts / 9E4 - v) < 1
    patched: new RegExp(
      String.raw`\[0\]\.pts!=null&&Math\.abs\(${NAME}\[0\]\.pts\/9e4-${NAME}\)<1`,
      "iu",
    ),
  },
  {
    id: "reanchor-after-buffer-cut",
    what: "the next append is re-anchored after a buffer cut ahead of the playhead (no jump of a minute or more after a quality pick)",
    // d ? (e = a.g.Zb(), f = a.g.W.getDuration(), ...
    site: new RegExp(
      String.raw`${NAME}=${NAME}\.g\.Zb\(\),${NAME}=${NAME}\.g\.W\.getDuration\(\)`,
      "u",
    ),
    // d ? (b.kd = !0, e = a.g.Zb(), f = a.g.W.getDuration(), ...
    patched: new RegExp(
      String.raw`\?\(${NAME}\.kd=(?:!0|true),${NAME}=${NAME}\.g\.Zb\(\),${NAME}=${NAME}\.g\.W\.getDuration\(\)`,
      "u",
    ),
  },
  {
    id: "piece-size-in-bytes",
    what: "a piece without a byte range is weighed in bytes, not bits",
    // b = a.bandwidth * (a.endTime - a.startTime) / 8; if (!isNaN(b) ...
    site: new RegExp(
      String.raw`\.bandwidth\*\(${NAME}\.endTime-${NAME}\.startTime\)(?:\/8)?;if\(!isNaN`,
      "u",
    ),
    patched: new RegExp(
      String.raw`\.bandwidth\*\(${NAME}\.endTime-${NAME}\.startTime\)\/8;if\(!isNaN`,
      "u",
    ),
  },
  {
    id: "auto-switch-keeps-the-piece",
    what: "an automatic quality switch keeps the piece under way when it still arrives in time",
    // k * 8 / l < ... || b.ab.h.g > k
    site: new RegExp(
      String.raw`\*8\/${NAME}<[^;]{1,60}\|\|${NAME}\.ab\.h\.g>${NAME}`,
      "u",
    ),
    // / (b.Fg ? Math.abs(a.g.eb()) : 1) - a.i.rebufferingGoal
    patched: new RegExp(
      String.raw`\.Fg\?Math\.abs\(${NAME}\.g\.eb\(\)\):1\)-${NAME}\.i\.rebufferingGoal`,
      "u",
    ),
  },
  {
    id: "prepared-lesson-first-piece",
    what: "a prepared lesson fetches the piece it starts with, not the one before",
    // g = b.segmentIndex.Yb(f); h = null;
    site: new RegExp(
      String.raw`${NAME}=${NAME}\.segmentIndex\.Yb\(${NAME}\)[;,]${NAME}=null`,
      "u",
    ),
    // g && (h = g.next().value); h || (h = b.segmentIndex.Ib())
    patched: new RegExp(
      String.raw`&&\(${NAME}=${NAME}\.next\(\)\.value\)[;,]${NAME}\|\|(?:\(${NAME})?=${NAME}\.segmentIndex\.Ib\(\)`,
      "u",
    ),
  },
  {
    id: "start-value-again-for-each-range",
    what: "every protected range of a piece starts with the same start value (whole AV1 pictures where the page itself unlocks the video)",
    // m = function (y, A) { var C = y; y += A; for (A = {}; C < y; A = { wd: ...
    // The web build moves `y += A` into the head of the loop.
    site: new RegExp(
      String.raw`function\(${NAME},${NAME}\)\{(?:${NAME}=${NAME};)?var ${NAME}=${NAME};(?:${NAME}\+=${NAME};for\(|for\(${NAME}\+=${NAME},)${NAME}=\{\};${NAME}<${NAME};${NAME}=\{wd:`,
      "u",
    ),
    // m = function (y, A) { l = b; var C = y; ...
    patched: new RegExp(
      String.raw`function\(${NAME},${NAME}\)\{${NAME}=${NAME};var ${NAME}=${NAME};(?:${NAME}\+=${NAME};for\(|for\(${NAME}\+=${NAME},)${NAME}=\{\};${NAME}<${NAME};${NAME}=\{wd:`,
      "u",
    ),
  },
  {
    id: "sound-in-one-step",
    what: "a frame of protected sound is decrypted in one call, not in one for each 16 bytes (less work for iPhones)",
    // f = d.tf; g = d.uf; f === 0 && (f = 1, g = 0)
    site: new RegExp(
      String.raw`${NAME}=${NAME}\.tf[;,]${NAME}=${NAME}\.uf[;,](?:${NAME}===0|\(${NAME}===0\|\|${NAME}===0\))&&\(${NAME}=1(?:e9)?,${NAME}=0\)`,
      "iu",
    ),
    // f = d.tf; g = d.uf; (f === 0 || g === 0) && (f = 1E9, g = 0)
    patched: new RegExp(
      String.raw`${NAME}=${NAME}\.tf[;,]${NAME}=${NAME}\.uf[;,]\(${NAME}===0\|\|${NAME}===0\)&&\(${NAME}=1e9,${NAME}=0\)`,
      "iu",
    ),
  },
];

export type MarkerState = "patched" | "missing" | "unknown";

export interface ShakaPatchReading {
  /** Every marker is there. */
  patched: boolean;
  markers: { id: string; state: MarkerState }[];
  /** Shaka's version, when the file states it. */
  version: string | null;
}

export function readShakaPatch(
  source: string,
  markers: ShakaPatchMarker[] = SHAKA_PATCH_MARKERS,
): ShakaPatchReading {
  const read = markers.map((marker) => ({
    id: marker.id,
    state: (marker.patched.test(source)
      ? "patched"
      : marker.site.test(source)
        ? "missing"
        : "unknown") as MarkerState,
  }));
  const version = /\.version=["'`]v?(\d+\.\d+\.\d+)["'`]/u.exec(source);
  return {
    patched: read.every((marker) => marker.state === "patched"),
    markers: read,
    version: version ? (version[1] ?? null) : null,
  };
}
