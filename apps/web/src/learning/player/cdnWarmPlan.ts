/**
 * Which files of a lesson the player will ask for first, worked out from its
 * manifest: what `cdnWarm.ts` asks the CDN to have ready. Plain text work
 * with no DOM or network, so it can be tested as it is.
 */

/** A video quality, and the files it needs from a moment on. */
interface TrackFiles {
  height: number | null;
  bandwidth: number;
  codecs: string;
  /** In playing order; addresses relative to the manifest. */
  segments: { uri: string; endSeconds: number; initUri: string | null }[];
}

interface DashPeriodState {
  start: number;
}

interface SegmentTemplate {
  timescale: number;
  offset: number;
  startNumber: number;
  initialization: string | null;
  media: string | null;
}

export interface WarmPlanOptions {
  startSeconds: number;
  /** How much video from there. */
  windowSeconds: number;
  /** The quality the player will start at, when one is settled. */
  height?: number;
  /** Otherwise: what the player assumes of the connection (bits/second). */
  bandwidthEstimate: number;
  /** The tallest quality the player picks by itself. */
  maxHeight?: number;
  canPlayAudio?: (codecs: string) => boolean;
  /**
   * The player's video codecs, best first ("av01", "avc1"): as the player
   * does, only the first one the manifest has is considered. Left out:
   * every video track.
   */
  videoCodecs?: readonly string[];
  /** The player's sound codecs, best first ("opus", "mp4a"). */
  audioCodecs?: readonly string[];
}

/** The tracks of the first codec in `codecs` that some track has (as Shaka). */
function ofPreferredCodec<Track extends { codecs: string }>(
  tracks: readonly Track[],
  codecs: readonly string[] | undefined,
): Track[] {
  for (const codec of codecs ?? []) {
    const matching = tracks.filter((track) => track.codecs.startsWith(codec));
    if (matching.length > 0) return matching;
  }
  return [...tracks];
}

/** Shaka's choice: the stream may use 95% of the estimate. */
const START_BANDWIDTH_SHARE = 0.95;

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`, "u").exec(tag);
  if (!match) return null;
  return (match[1] ?? "")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&amp;/gu, "&");
}

/** `PT1H2M3.5S` in seconds. */
function isoSeconds(value: string | null): number | null {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/u.exec(value ?? "");
  if (!match) return null;
  return (
    Number(match[1] ?? 0) * 3600 +
    Number(match[2] ?? 0) * 60 +
    Number(match[3] ?? 0)
  );
}

function fillTemplate(
  template: string,
  representationId: string,
  segmentNumber: number,
): string {
  return template
    .replace(/\$RepresentationID\$/gu, () => representationId)
    .replace(/\$Number(?:%0(\d+)d)?\$/gu, (_match, width?: string) =>
      String(segmentNumber).padStart(Number(width ?? 0), "0"),
    );
}

function templateFrom(
  tag: string,
  inherited: SegmentTemplate | null,
): SegmentTemplate {
  const numberOr = (name: string, fallback: number) => {
    const value = Number(attribute(tag, name) ?? Number.NaN);
    return Number.isFinite(value) ? value : fallback;
  };
  return {
    timescale: numberOr("timescale", inherited?.timescale ?? 1) || 1,
    offset: numberOr("presentationTimeOffset", inherited?.offset ?? 0),
    startNumber: numberOr("startNumber", inherited?.startNumber ?? 1),
    initialization:
      attribute(tag, "initialization") ?? inherited?.initialization ?? null,
    media: attribute(tag, "media") ?? inherited?.media ?? null,
  };
}

/**
 * The video and audio tracks of an MPD as our encoders write them: numbered
 * segments with a timeline, in one or several periods (a track's periods are
 * joined). Anything else yields no segments.
 */
function readDashTracks(mpd: string): {
  video: TrackFiles[];
  audio: TrackFiles[];
} {
  const tracks = {
    video: new Map<string, TrackFiles>(),
    audio: new Map<string, TrackFiles>(),
  };
  let period: DashPeriodState = { start: 0 };
  let nextPeriodStart = 0;
  let kind: "video" | "audio" | null = null;
  let setCodecs = "";
  let setTemplate: SegmentTemplate | null = null;
  let template: SegmentTemplate | null = null;
  let timeline: { t: number; d: number }[] = [];
  let setTimeline: { t: number; d: number }[] = [];
  let representation: {
    id: string;
    height: number | null;
    bandwidth: number;
    codecs: string;
    base: string;
  } | null = null;

  const closeRepresentation = () => {
    const current = representation;
    representation = null;
    const used = template;
    const pieces = timeline.length > 0 ? timeline : setTimeline;
    if (!current || !kind || !used?.media || pieces.length === 0) return;
    const key = `${current.codecs.split(".")[0] ?? ""}:${
      current.height ?? current.bandwidth
    }`;
    // Audio periods may differ in measured bandwidth: joined by codec.
    const trackKey =
      kind === "audio" ? (current.codecs.split(".")[0] ?? "") : key;
    const known = tracks[kind].get(trackKey);
    const track: TrackFiles = known ?? {
      height: current.height,
      bandwidth: current.bandwidth,
      codecs: current.codecs,
      segments: [],
    };
    // A lesson's quality is as demanding as its most demanding period.
    track.bandwidth = Math.max(track.bandwidth, current.bandwidth);
    const initUri = used.initialization
      ? current.base + fillTemplate(used.initialization, current.id, 0)
      : null;
    pieces.forEach((piece, index) => {
      track.segments.push({
        uri:
          current.base +
          fillTemplate(
            used.media as string,
            current.id,
            used.startNumber + index,
          ),
        endSeconds:
          period.start + (piece.t + piece.d - used.offset) / used.timescale,
        initUri,
      });
    });
    tracks[kind].set(trackKey, track);
  };

  const scanner =
    /<(\/?)(Period|AdaptationSet|Representation|SegmentTemplate|SegmentTimeline|BaseURL|S)\b([^>]*?)(\/?)>([^<]*)/gu;
  for (const match of mpd.matchAll(scanner)) {
    const closing = match[1] === "/";
    const name = match[2];
    const tag = match[3] ?? "";
    const selfClosed = match[4] === "/";
    if (name === "Period" && !closing) {
      const start = isoSeconds(attribute(tag, "start")) ?? nextPeriodStart;
      period = { start };
      nextPeriodStart = start + (isoSeconds(attribute(tag, "duration")) ?? 0);
    } else if (name === "AdaptationSet" && !closing) {
      const type =
        attribute(tag, "contentType") ?? attribute(tag, "mimeType") ?? "";
      kind = type.startsWith("video")
        ? "video"
        : type.startsWith("audio")
          ? "audio"
          : null;
      setCodecs = attribute(tag, "codecs") ?? "";
      setTemplate = null;
      setTimeline = [];
      representation = null;
    } else if (name === "Representation") {
      if (closing) {
        closeRepresentation();
        continue;
      }
      const height = Number(attribute(tag, "height") ?? Number.NaN);
      representation = {
        id: attribute(tag, "id") ?? "",
        height: Number.isFinite(height) ? height : null,
        bandwidth: Number(attribute(tag, "bandwidth") ?? 0) || 0,
        codecs: attribute(tag, "codecs") ?? setCodecs,
        base: "",
      };
      template = setTemplate;
      timeline = [];
      if (selfClosed) closeRepresentation();
    } else if (name === "BaseURL" && !closing) {
      if (representation) representation.base = (match[5] ?? "").trim();
    } else if (name === "SegmentTemplate" && !closing) {
      if (representation) template = templateFrom(tag, setTemplate);
      else setTemplate = templateFrom(tag, null);
    } else if (name === "S" && !closing) {
      const target = representation ? timeline : setTimeline;
      const last = target.at(-1);
      const duration = Number(attribute(tag, "d") ?? 0);
      let time = Number(attribute(tag, "t") ?? (last ? last.t + last.d : 0));
      const repeat = Math.max(0, Number(attribute(tag, "r") ?? 0) || 0);
      // A malformed count must not run away with the page.
      for (let index = 0; index <= Math.min(repeat, 20_000); index += 1) {
        target.push({ t: time, d: duration });
        time += duration;
      }
    }
  }
  return {
    video: [...tracks.video.values()],
    audio: [...tracks.audio.values()],
  };
}

function chooseVideo<
  Track extends { height: number | null; bandwidth: number },
>(
  tracks: readonly Track[],
  options: WarmPlanOptions,
  audioBandwidth = 0,
): Track | null {
  const byBandwidth = [...tracks].sort((a, b) => a.bandwidth - b.bandwidth);
  if (options.height) {
    const wanted = options.height;
    const exact = byBandwidth.find((track) => track.height === wanted);
    if (exact) return exact;
    const below = byBandwidth.filter(
      (track) => track.height !== null && track.height <= wanted,
    );
    return below.at(-1) ?? byBandwidth[0] ?? null;
  }
  const allowed = byBandwidth.filter(
    (track) =>
      track.height === null || track.height <= (options.maxHeight ?? Infinity),
  );
  const usable = allowed.length > 0 ? allowed : byBandwidth;
  const affordable = usable.filter(
    (track) =>
      track.bandwidth + audioBandwidth <=
      options.bandwidthEstimate * START_BANDWIDTH_SHARE,
  );
  return affordable.at(-1) ?? usable[0] ?? null;
}

function filesFrom(track: TrackFiles, options: WarmPlanOptions): string[] {
  const end = options.startSeconds + options.windowSeconds;
  const files: string[] = [];
  let previousEnd = 0;
  for (const segment of track.segments) {
    const start = previousEnd;
    previousEnd = segment.endSeconds;
    if (segment.endSeconds <= options.startSeconds) continue;
    if (start >= end) break;
    if (segment.initUri && !files.includes(segment.initUri)) {
      files.push(segment.initUri);
    }
    files.push(segment.uri);
  }
  return files;
}

/** The files a DASH lesson starts with; audio and video take turns. */
export function planDashWarm(mpd: string, options: WarmPlanOptions): string[] {
  const { video, audio } = readDashTracks(mpd);
  const sound =
    ofPreferredCodec(
      audio.filter((track) => options.canPlayAudio?.(track.codecs) ?? true),
      options.audioCodecs,
    )[0] ?? null;
  const picture = chooseVideo(
    ofPreferredCodec(video, options.videoCodecs),
    options,
    sound?.bandwidth ?? 0,
  );
  const lists = [picture, sound].map((track) =>
    track ? filesFrom(track, options) : [],
  );
  const files: string[] = [];
  const longest = Math.max(...lists.map((list) => list.length));
  for (let index = 0; index < longest; index += 1) {
    for (const list of lists) {
      const file = list[index];
      if (file) files.push(file);
    }
  }
  return files;
}

/** The variant playlist an HLS lesson starts with, relative to the master. */
export function chooseHlsVariant(
  master: string,
  options: WarmPlanOptions,
): string | null {
  const lines = master.split(/\r?\n/u);
  const variants: { uri: string; height: number | null; bandwidth: number }[] =
    [];
  lines.forEach((line, index) => {
    if (!line.startsWith("#EXT-X-STREAM-INF:")) return;
    const uri = lines[index + 1]?.trim();
    if (!uri || uri.startsWith("#")) return;
    const bandwidth = Number(/[:,]BANDWIDTH=(\d+)/u.exec(line)?.[1] ?? 0);
    const height = Number(
      /RESOLUTION=\d+x(\d+)/u.exec(line)?.[1] ?? Number.NaN,
    );
    variants.push({
      uri,
      bandwidth,
      height: Number.isFinite(height) ? height : null,
    });
  });
  return chooseVideo(variants, options)?.uri ?? null;
}

/** The files of a variant playlist the start needs, relative to it. */
export function planHlsWarm(
  playlist: string,
  options: WarmPlanOptions,
): string[] {
  const segments: TrackFiles["segments"] = [];
  let initUri: string | null = null;
  let duration: number | null = null;
  let time = 0;
  for (const raw of playlist.split(/\r?\n/u)) {
    const line = raw.trim();
    if (line.startsWith("#EXTINF:")) {
      duration = Number.parseFloat(line.slice("#EXTINF:".length)) || 0;
    } else if (line.startsWith("#EXT-X-MAP:")) {
      initUri = attribute(line.replace(/[:,]/gu, " "), "URI");
    } else if (line && !line.startsWith("#") && duration !== null) {
      time += duration;
      segments.push({ uri: line, endSeconds: time, initUri });
      duration = null;
    }
  }
  return filesFrom(
    { height: null, bandwidth: 0, codecs: "", segments },
    options,
  );
}

/**
 * A media address as the CDN's own name for the file (its key) and the CDN's
 * base address: everything before the protected folder. Null for a public
 * file or any other address, which cannot be warmed.
 */
export function splitMediaUrl(
  url: string,
): { base: string; key: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const match = /^(.*?)\/((?:protected\/)?transcoded\/.+)$/u.exec(
    parsed.pathname,
  );
  if (!match?.[2]) return null;
  let key: string;
  try {
    key = decodeURIComponent(match[2]);
  } catch {
    return null;
  }
  return { base: `${parsed.origin}${match[1] ?? ""}`, key };
}
