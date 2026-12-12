/**
 * A DASH manifest (MPD) over the CMAF files an HLS run already wrote: the
 * same `init_*.mp4` and `segment_*.m4s`, nothing encoded or stored twice
 * (docs/media-worker-prd.md). Segment lists and lengths come from each
 * track's HLS media playlist; codec strings and track facts from its init
 * segment. MPEG-TS output has no init segment, so no MPD is made for it.
 */
import fsp from "node:fs/promises";
import path from "node:path";

export interface DashTrack {
  /** The track's folder, and its Representation id: `720p`, `audio-64k`. */
  id: string;
  kind: "video" | "audio";
  codecs: string;
  /** Ticks per second (the track's `mdhd`). */
  timescale: number;
  /** Relative to the MPD. */
  initialization: string;
  /** Segment template relative to the MPD, with `$Number%0Nd$`. */
  media: string;
  startNumber: number;
  /** Segment lengths in seconds, as the HLS playlist states them. */
  durations: number[];
  /** Peak segment bit rate, bits per second. */
  bandwidth: number;
  width?: number;
  height?: number;
  frameRate?: number;
  sampleRate?: number;
  channels?: number;
}

export interface MediaPlaylist {
  /** The `#EXT-X-MAP` URI; null for MPEG-TS output. */
  map: string | null;
  segments: { uri: string; duration: number }[];
}

export function parseMediaPlaylist(playlist: string): MediaPlaylist {
  let map: string | null = null;
  let duration: number | null = null;
  const segments: MediaPlaylist["segments"] = [];
  for (const raw of playlist.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("#EXT-X-MAP:")) {
      map = /URI="([^"]+)"/.exec(line)?.[1] ?? null;
    } else if (line.startsWith("#EXTINF:")) {
      duration = Number.parseFloat(line.slice("#EXTINF:".length));
    } else if (line !== "" && !line.startsWith("#") && duration !== null) {
      segments.push({ uri: line, duration });
      duration = null;
    }
  }
  return { map, segments };
}

interface Box {
  type: string;
  /** The box's content, after its header. */
  body: Buffer;
}

function boxes(data: Buffer): Box[] {
  const found: Box[] = [];
  let at = 0;
  while (at + 8 <= data.length) {
    let size = data.readUInt32BE(at);
    let header = 8;
    if (size === 1) {
      size = Number(data.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = data.length - at;
    if (size < header || at + size > data.length) break;
    found.push({
      type: data.toString("latin1", at + 4, at + 8),
      body: data.subarray(at + header, at + size),
    });
    at += size;
  }
  return found;
}

function child(data: Buffer, ...types: string[]): Buffer | null {
  let current = data;
  for (const type of types) {
    const next = boxes(current).find((box) => box.type === type);
    if (!next) return null;
    current = next.body;
  }
  return current;
}

const hex = (value: number) => value.toString(16).padStart(2, "0");

function avcCodec(type: string, avcC: Buffer): string {
  return `${type}.${hex(avcC[1]!)}${hex(avcC[2]!)}${hex(avcC[3]!)}`;
}

/** ISO/IEC 14496-15 annex E. */
function hevcCodec(type: string, hvcC: Buffer): string {
  const space = ["", "A", "B", "C"][hvcC[1]! >> 6]!;
  const tier = (hvcC[1]! >> 5) & 1 ? "H" : "L";
  // The compatibility flags, written in reverse bit order.
  let flags = hvcC.readUInt32BE(2);
  let reversed = 0;
  for (let i = 0; i < 32; i++) {
    reversed = reversed * 2 + (flags & 1);
    flags >>>= 1;
  }
  const constraints = [...hvcC.subarray(6, 12)];
  while (constraints.length > 0 && constraints.at(-1) === 0) constraints.pop();
  return [
    type,
    `${space}${hvcC[1]! & 0x1f}`,
    reversed.toString(16).toUpperCase(),
    `${tier}${hvcC[12]!}`,
    ...constraints.map((byte) => byte.toString(16).toUpperCase()),
  ].join(".");
}

/** AV1 codecs string: profile, level and tier, bit depth. */
function av1Codec(av1C: Buffer): string {
  const profile = av1C[1]! >> 5;
  const level = String(av1C[1]! & 0x1f).padStart(2, "0");
  const tier = av1C[2]! >> 7 ? "H" : "M";
  const highBitDepth = (av1C[2]! >> 6) & 1;
  const twelveBit = (av1C[2]! >> 5) & 1;
  const depth = highBitDepth ? (twelveBit ? "12" : "10") : "08";
  return `av01.${profile}.${level}${tier}.${depth}`;
}

/** An MPEG-4 descriptor's tag and content (ISO/IEC 14496-1). */
function descriptor(data: Buffer, at: number) {
  const tag = data[at]!;
  let length = 0;
  let next = at + 1;
  for (let i = 0; i < 4; i++) {
    const byte = data[next++]!;
    length = (length << 7) | (byte & 0x7f);
    if (!(byte & 0x80)) break;
  }
  return { tag, body: data.subarray(next, next + length) };
}

/** `mp4a.40.<audio object type>` and the channel count, from `esds`. */
function aacInfo(esds: Buffer): { codecs: string; channels: number } {
  // Version and flags, then the ES descriptor: id (2), flags (1), then the
  // decoder configuration with the AudioSpecificConfig inside it.
  const es = descriptor(esds, 4);
  const config = descriptor(es.body, 3);
  if (es.tag !== 0x03 || config.tag !== 0x04) {
    throw new Error("Unreadable esds box.");
  }
  const objectType = config.body[0]!;
  const specific = descriptor(config.body, 13);
  if (objectType !== 0x40 || specific.tag !== 0x05) {
    return { codecs: `mp4a.${hex(objectType)}`, channels: 0 };
  }
  const bits = specific.body.readUInt16BE(0);
  // Object type (5 bits), sampling frequency index (4), channels (4).
  return { codecs: `mp4a.40.${bits >> 11}`, channels: (bits >> 3) & 0x0f };
}

export type InitSegmentInfo = Pick<
  DashTrack,
  | "kind"
  | "codecs"
  | "timescale"
  | "width"
  | "height"
  | "sampleRate"
  | "channels"
>;

/** What an MPD needs to know about a one-track fMP4 init segment. */
export function readInitSegment(data: Buffer): InitSegmentInfo {
  const moov = child(data, "moov");
  const tracks = moov ? boxes(moov).filter((box) => box.type === "trak") : [];
  if (tracks.length !== 1) {
    throw new Error("The init segment does not hold exactly one track.");
  }
  const mdia = child(tracks[0]!.body, "mdia");
  const mdhd = mdia && child(mdia, "mdhd");
  const stsd = mdia && child(mdia, "minf", "stbl", "stsd");
  // `stsd`: version and flags, entry count, then the sample entries.
  const entry = stsd ? boxes(stsd.subarray(8))[0] : undefined;
  if (!mdhd || !entry) throw new Error("The init segment is incomplete.");
  const timescale = mdhd.readUInt32BE(mdhd[0] === 1 ? 20 : 12);
  // Child boxes follow the fixed fields of the sample entry.
  const config = (type: string, offset: number) => {
    const found = child(entry.body.subarray(offset), type);
    if (!found) throw new Error(`The ${entry.type} entry has no ${type} box.`);
    return found;
  };
  const video = (codecs: string): InitSegmentInfo => ({
    kind: "video",
    codecs,
    timescale,
    width: entry.body.readUInt16BE(24),
    height: entry.body.readUInt16BE(26),
  });
  switch (entry.type) {
    case "avc1":
    case "avc3":
      return video(avcCodec(entry.type, config("avcC", 78)));
    case "hvc1":
    case "hev1":
      return video(hevcCodec(entry.type, config("hvcC", 78)));
    case "av01":
      return video(av1Codec(config("av1C", 78)));
    case "mp4a": {
      const info = aacInfo(config("esds", 28));
      return { kind: "audio", timescale, sampleRate: timescale, ...info };
    }
    case "Opus":
      return {
        kind: "audio",
        codecs: "opus",
        timescale,
        sampleRate: 48_000,
        channels: config("dOps", 28)[1]!,
      };
    default:
      throw new Error(`Unsupported sample entry: ${entry.type}.`);
  }
}

/** `segment_00000.m4s`, `segment_00001.m4s`, … as one numbered template. */
function segmentTemplateOf(uris: readonly string[]) {
  const first = /^(.*?)(\d+)(\.[a-z0-9]+)$/i.exec(uris[0] ?? "");
  if (!first) throw new Error("The segments are not numbered.");
  const [, stem = "", digits = "", extension = ""] = first;
  const startNumber = Number(digits);
  const width = digits.length;
  uris.forEach((uri, index) => {
    const number = String(startNumber + index).padStart(width, "0");
    if (uri !== `${stem}${number}${extension}`) {
      throw new Error(`The segments are not in sequence at ${uri}.`);
    }
  });
  return { media: `${stem}$Number%0${width}d$${extension}`, startNumber };
}

/**
 * One track of an HLS run on disk (`<root>/<folder>/<playlist>`), or null
 * when it is not fMP4 (MPEG-TS), which DASH output is not made from.
 */
export async function readDashTrack(input: {
  root: string;
  folder: string;
  playlist: string;
  frameRate?: number;
}): Promise<DashTrack | null> {
  const dir = path.join(input.root, input.folder);
  const { map, segments } = parseMediaPlaylist(
    await fsp.readFile(path.join(dir, input.playlist), "utf8"),
  );
  if (!map) return null;
  if (segments.length === 0) {
    throw new Error(`${input.folder} has no segments.`);
  }
  const info = readInitSegment(await fsp.readFile(path.join(dir, map)));
  const { media, startNumber } = segmentTemplateOf(
    segments.map((segment) => segment.uri),
  );
  // A very short last segment would overstate the peak.
  const longest = Math.max(...segments.map((segment) => segment.duration));
  let bandwidth = 0;
  for (const { uri, duration } of segments) {
    if (duration < longest / 2) continue;
    const { size } = await fsp.stat(path.join(dir, uri));
    bandwidth = Math.max(bandwidth, Math.ceil((size * 8) / duration));
  }
  return {
    id: input.folder,
    ...info,
    ...(info.kind === "video" && input.frameRate
      ? { frameRate: input.frameRate }
      : {}),
    initialization: `${input.folder}/${map}`,
    media: `${input.folder}/${media}`,
    startNumber,
    durations: segments.map((segment) => segment.duration),
    bandwidth,
  };
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function attributes(values: Record<string, string | number | undefined>) {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ` ${name}="${escapeXml(String(value))}"`)
    .join("");
}

/** 29.97 as `30000/1001`; DASH takes no decimals. */
function frameRateText(fps: number | undefined): string | undefined {
  if (!fps || fps <= 0) return undefined;
  if (Math.abs(fps - Math.round(fps)) < 0.001) return String(Math.round(fps));
  const ntsc = Math.ceil(fps);
  if (Math.abs(fps - (ntsc * 1000) / 1001) < 0.01) return `${ntsc * 1000}/1001`;
  return `${Math.round(fps * 1000)}/1000`;
}

const isoDuration = (seconds: number) => `PT${Number(seconds.toFixed(3))}S`;

/** `<S>` runs; times are cumulative, so tick rounding never adds up. */
function timeline(track: DashTrack): string[] {
  const runs: { t: number; d: number; r: number }[] = [];
  let seconds = 0;
  let start = 0;
  for (const duration of track.durations) {
    seconds += duration;
    const end = Math.round(seconds * track.timescale);
    const d = end - start;
    const last = runs.at(-1);
    if (last && last.d === d) last.r += 1;
    else runs.push({ t: start, d, r: 0 });
    start = end;
  }
  return runs.map(
    (run, index) =>
      `            <S${attributes({
        t: index === 0 ? run.t : undefined,
        d: run.d,
        r: run.r || undefined,
      })}/>`,
  );
}

function representation(track: DashTrack): string[] {
  return [
    `      <Representation${attributes({
      id: track.id,
      codecs: track.codecs,
      bandwidth: track.bandwidth,
      width: track.width,
      height: track.height,
      frameRate: frameRateText(track.frameRate),
      audioSamplingRate: track.sampleRate,
    })}>`,
    ...(track.channels
      ? [
          `        <AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="${track.channels}"/>`,
        ]
      : []),
    `        <SegmentTemplate${attributes({
      timescale: track.timescale,
      initialization: track.initialization,
      media: track.media,
      startNumber: track.startNumber,
    })}>`,
    "          <SegmentTimeline>",
    ...timeline(track),
    "          </SegmentTimeline>",
    "        </SegmentTemplate>",
    "      </Representation>",
  ];
}

/**
 * A static, single-period MPD over these tracks: one video AdaptationSet and
 * one audio AdaptationSet. Audio that a later `first_ready` run encoded again
 * with the same settings (`audio-64k-r2`) is left out, so the earlier run's
 * track is the one listed.
 */
export function buildDashManifest(tracks: readonly DashTrack[]): string {
  if (tracks.length === 0) throw new Error("An MPD needs a track.");
  const video = tracks
    .filter((track) => track.kind === "video")
    .sort((a, b) => b.height! - a.height! || b.bandwidth - a.bandwidth);
  const audio = new Map<string, DashTrack>();
  for (const track of tracks) {
    if (track.kind !== "audio") continue;
    const same = track.id.replace(/-r\d+$/, "");
    if (!audio.has(same)) audio.set(same, track);
  }
  const total = (track: DashTrack) =>
    track.durations.reduce((sum, duration) => sum + duration, 0);
  const longestSegment = Math.max(
    ...tracks.flatMap((track) => track.durations),
  );
  const sets = [
    { contentType: "video", tracks: video },
    {
      contentType: "audio",
      tracks: [...audio.values()].sort((a, b) => b.bandwidth - a.bandwidth),
    },
  ].filter((set) => set.tracks.length > 0);
  return `${[
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<MPD${attributes({
      xmlns: "urn:mpeg:dash:schema:mpd:2011",
      profiles: "urn:mpeg:dash:profile:isoff-live:2011",
      type: "static",
      mediaPresentationDuration: isoDuration(Math.max(...tracks.map(total))),
      maxSegmentDuration: isoDuration(longestSegment),
      minBufferTime: isoDuration(longestSegment),
    })}>`,
    '  <Period id="0" start="PT0S">',
    ...sets.flatMap((set, index) => [
      `    <AdaptationSet${attributes({
        id: index,
        contentType: set.contentType,
        mimeType: `${set.contentType}/mp4`,
        segmentAlignment: "true",
        startWithSAP: 1,
      })}>`,
      ...set.tracks.flatMap(representation),
      "    </AdaptationSet>",
    ]),
    "  </Period>",
    "</MPD>",
  ].join("\n")}\n`;
}
