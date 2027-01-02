/**
 * Reads a recording: reloads, jumps of the playhead, black time without a
 * loader, refused requests, how the clock ran. Pure functions over plain
 * data (types.ts); unit tests are in scripts/player-gate/analysis.test.ts.
 */
import { PATTERN_REPEATS_S } from "./png.ts";
import type {
  Look,
  Metrics,
  PageEvent,
  RecordedRequest,
  Recording,
  Sample,
  TestAction,
  TrackReading,
} from "./types.ts";

const seconds = (ms: number) => Math.round(ms) / 1000;
const round = (value: number, digits = 2) => {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
};

/** The main video shows a picture. */
export const hasPicture = (sample: Sample): boolean =>
  sample.video &&
  (sample.rs ?? 0) >= 2 &&
  (sample.h ?? 0) > 0 &&
  sample.hidden !== true;

// ---------------------------------------------------------------- reloads

/** Page loads after the first one. The test navigates once per case. */
export function countPageReloads(events: PageEvent[]): number {
  const documents = events.filter((event) => event.kind === "doc").length;
  return Math.max(0, documents - 1);
}

/**
 * How often the player loaded a lesson it had already loaded in the same
 * page (a recovery, a change of codec, a restart). Counted from the player's
 * own `shaka-load` mark, which carries the lesson's id.
 */
export function countLessonReloads(events: PageEvent[]): number {
  const loaded = new Set<string>();
  let reloads = 0;
  let last: string | null = null;
  // The player's own second try of a load that failed (a passing 503) is
  // no reload under the learner: it has its own mark. The mark comes before
  // the wait; given up for another lesson, it excuses nothing.
  let retrying = false;
  for (const event of events) {
    if (event.kind !== "mark") continue;
    if (event.name === "load-retry") retrying = true;
    if (event.name !== "shaka-load") continue;
    const id = (event.detail as { id?: unknown } | null)?.id;
    const key = `${event.doc}:${typeof id === "string" || typeof id === "number" ? id : "?"}`;
    if (loaded.has(key) && !(retrying && key === last)) reloads += 1;
    loaded.add(key);
    last = key;
    retrying = false;
  }
  return reloads;
}

export const countMarks = (events: PageEvent[], name: string): number =>
  events.filter((event) => event.kind === "mark" && event.name === name).length;

// ------------------------------------------------------------------ jumps

export interface Jump {
  w: number;
  from: number;
  to: number;
  /** Wall seconds between the two readings. */
  wallS: number;
}

export interface JumpOptions {
  /** A step of the playhead larger than this, beyond real time, is a jump. */
  thresholdS?: number;
  /**
   * For this long after a seek by the test, a reading that is not at the
   * seek's place was taken before the seek landed, and is left out.
   */
  seekLandMs?: number;
  /** A lesson change by the test excuses steps for this long at most. */
  lessonChangeExcuseMs?: number;
}

/**
 * When the picture of a lesson opened at `clickW` is there: the first
 * reading with a picture after the old picture went away, the video
 * element was swapped or it plays another file (null: not seen).
 */
function changedPictureAt(
  samples: Sample[],
  clickW: number,
  path?: string,
): number | null {
  const before = samples.findLast((s) => s.w < clickW && s.video);
  // The old lesson's own file showing again is not the new lesson's
  // picture: a reload of the old lesson can end just after the click.
  const files = fileOfReadings(samples);
  const oldFile = fileBefore(samples, files, clickW);
  let changed = false;
  for (const [index, sample] of samples.entries()) {
    if (sample.w < clickW) continue;
    if (path !== undefined && sample.path !== path) continue;
    const file = files[index];
    const old = oldFile !== undefined && file === oldFile;
    changed ||=
      !hasPicture(sample) ||
      sample.id !== before?.id ||
      (oldFile !== undefined && file !== undefined && !old);
    if (changed && hasPicture(sample) && !old) return sample.w;
  }
  return null;
}

/**
 * Steps of the playhead that nothing explains: forward by more than the
 * time in which the video could play allows, plus the threshold, or
 * backward by more than the threshold.
 *
 * - A new page load or another lesson's page starts a new count.
 * - After a seek by the test the playhead is held to the place of that
 *   seek: play that resumes elsewhere is a jump.
 * - A lesson change by the test excuses steps until the new lesson's first
 *   picture, not after it.
 * - Time in which the video had no data does not count as time to play in.
 * - The media element's own `seeking` event excuses nothing: the player
 *   seeks by itself when it jumps.
 */
export function findJumps(
  samples: Sample[],
  actions: TestAction[],
  options: JumpOptions = {},
): Jump[] {
  const thresholdS = options.thresholdS ?? 2;
  const landMs = options.seekLandMs ?? 2_000;
  const place = (action: TestAction) => Number.parseFloat(action.detail ?? "");
  const seeks = actions.filter(
    (action) => action.kind === "seek" && Number.isFinite(place(action)),
  );
  const excuses = [
    ...actions
      .filter((action) => action.kind === "lesson-change")
      .map((action) => {
        const cap = action.w + (options.lessonChangeExcuseMs ?? 20_000);
        const pictureAt = changedPictureAt(samples, action.w);
        return { from: action.w, until: Math.min(pictureAt ?? cap, cap) };
      }),
    // A seek that does not say where to: all that can be done is to look away.
    ...actions
      .filter((action) => action.kind === "seek" && !seeks.includes(action))
      .map((action) => ({ from: action.w, until: action.w + 5_000 })),
  ];
  const excused = (w: number) =>
    excuses.some((excuse) => excuse.from <= w && w <= excuse.until);

  const jumps: Jump[] = [];
  let previous: Pick<Sample, "w" | "doc" | "path" | "rate" | "ct"> | null =
    null;
  let landing: { ct: number; until: number } | null = null;
  let nextSeek = 0;
  // Wall time since `previous` in which the video could play.
  let playableMs = 0;
  let lastPlayableW: number | null = null;
  for (const sample of samples) {
    for (; (seeks[nextSeek]?.w ?? Infinity) <= sample.w; nextSeek++) {
      const seek = seeks[nextSeek] as TestAction;
      previous = { ...sample, w: seek.w, ct: place(seek), rate: 1 };
      landing = { ct: place(seek), until: seek.w + landMs };
      playableMs = 0;
      lastPlayableW = null;
    }
    const playable =
      sample.video &&
      sample.ct !== undefined &&
      (sample.rs ?? 0) >= 2 &&
      !sample.seeking &&
      !(
        landing &&
        sample.w <= landing.until &&
        Math.abs(sample.ct - landing.ct) > thresholdS
      );
    if (!playable) {
      lastPlayableW = null;
      continue;
    }
    if (lastPlayableW !== null) playableMs += sample.w - lastPlayableW;
    lastPlayableW = sample.w;
    if (
      previous &&
      previous.doc === sample.doc &&
      previous.path === sample.path &&
      !excused(sample.w)
    ) {
      const rate = Math.max(previous.rate ?? 1, sample.rate ?? 1, 1);
      const step = (sample.ct ?? 0) - (previous.ct ?? 0);
      if (
        step > (playableMs / 1000) * rate + thresholdS ||
        step < -thresholdS
      ) {
        jumps.push({
          w: sample.w,
          from: round(previous.ct ?? 0),
          to: round(sample.ct ?? 0),
          wallS: round((sample.w - previous.w) / 1000),
        });
      }
    }
    previous = sample;
    playableMs = 0;
  }
  return jumps;
}

// ------------------------------------------------- black without a loader

export interface BlackStretch {
  w: number;
  seconds: number;
  /** The loader was up right before: it went off before the picture came. */
  afterLoader: boolean;
}

/**
 * The player's loader comes only once a wait is half a second old. A busy
 * computer is late with it, and readings are taken every tenth of a second.
 */
const LOADER_DUE_S = 1.5;

export interface BlackReading {
  /** Seconds of black with no loader, counting only what exceeds the grace. */
  overS: number;
  /** The longest single stretch. */
  longestS: number;
  /** All black between a loader going off and the picture. */
  afterLoaderS: number;
  stretches: BlackStretch[];
}

/**
 * Time in which the player is on the page, shows no picture, and neither
 * the player's loader nor the page's own "opening" cover is up. A time
 * without readings (a busy page takes none) is black when the readings on
 * both sides of it are; when it ends with a picture, the black is counted
 * up to its last reading only. `longestReadingGapS` reports such times.
 */
export function blackWithoutLoader(
  samples: Sample[],
  options: { graceS?: number; maxGapMs?: number } = {},
): BlackReading {
  const graceS = options.graceS ?? LOADER_DUE_S;
  const maxGapMs = options.maxGapMs ?? 1_500;
  const stretches: BlackStretch[] = [];
  let startW: number | null = null;
  let lastW = 0;
  let lastDoc = 0;
  let afterLoader = false;
  // A loader was up, and no picture has come since.
  let loaderSeen = false;
  let doc = 0;
  const close = (endW: number) => {
    if (startW !== null && endW > startW) {
      stretches.push({
        w: startW,
        seconds: seconds(endW - startW),
        afterLoader,
      });
    }
    startW = null;
  };
  for (const sample of samples) {
    if (sample.doc !== doc) loaderSeen = false;
    doc = sample.doc;
    const black =
      sample.root && !hasPicture(sample) && !sample.loader && !sample.opening;
    if (startW !== null && sample.doc !== lastDoc) close(lastW);
    if (black) {
      if (startW === null) {
        startW = sample.w;
        afterLoader = loaderSeen;
      }
      lastW = sample.w;
      lastDoc = sample.doc;
    } else if (startW !== null) {
      // The stretch ends at the first good reading, when that came soon.
      close(sample.w - lastW <= maxGapMs ? sample.w : lastW);
    }
    if (sample.loader) loaderSeen = true;
    else if (hasPicture(sample)) loaderSeen = false;
  }
  close(lastW);
  const overS = stretches.reduce(
    (sum, stretch) => sum + Math.max(0, stretch.seconds - graceS),
    0,
  );
  return {
    overS: round(overS),
    longestS: stretches.reduce((max, s) => Math.max(max, s.seconds), 0),
    afterLoaderS: stretches
      .filter((s) => s.afterLoader)
      .reduce((sum, s) => round(sum + s.seconds), 0),
    stretches,
  };
}

/**
 * The longest time between two readings of one page load, in seconds. A
 * page that takes no readings for long was too busy to be measured.
 */
export function longestReadingGapS(samples: Sample[]): number | null {
  let longest: number | null = null;
  samples.forEach((sample, index) => {
    const previous = samples[index - 1];
    if (index === 0) longest = 0;
    else if (previous?.doc === sample.doc) {
      longest = Math.max(longest ?? 0, sample.w - previous.w);
    }
  });
  return longest === null ? null : seconds(longest);
}

// ---------------------------------------------------------------- requests

export interface RequestReading {
  /** Lesson file requests seen. */
  media: number;
  /** Answered 401 or 403. */
  refused: number;
  /** Refused, and the same file was not served within the heal window. */
  refusedUnhealed: number;
  /** Init or media pieces asked without a playback token. */
  withoutToken: number;
  /** Those of the tokenless ones that were refused. */
  refusedWithoutToken: number;
  /** Answered 5xx. */
  serverErrors: number;
  /** Failed on the line (not cancelled). */
  failed: number;
}

const MEDIA_KINDS = new Set(["manifest", "init", "segment", "key"]);

/**
 * A refused request counts as healed when the same file is served later
 * (the player renewed its token and asked again), which is what a silent
 * renewal looks like from outside.
 */
export function readRequests(
  requests: RecordedRequest[],
  options: { healWindowMs?: number } = {},
): RequestReading {
  const healWindowMs = options.healWindowMs ?? 20_000;
  const media = requests.filter((request) => MEDIA_KINDS.has(request.kind));
  const reading: RequestReading = {
    media: media.length,
    refused: 0,
    refusedUnhealed: 0,
    withoutToken: 0,
    refusedWithoutToken: 0,
    serverErrors: 0,
    failed: 0,
  };
  for (const request of media) {
    const piece = request.kind === "init" || request.kind === "segment";
    if (piece && !request.hasToken) reading.withoutToken += 1;
    if (request.failure) reading.failed += 1;
    if ((request.status ?? 0) >= 500) reading.serverErrors += 1;
    if (request.status !== 401 && request.status !== 403) continue;
    reading.refused += 1;
    if (piece && !request.hasToken) reading.refusedWithoutToken += 1;
    const healed = media.some(
      (later) =>
        later.w > request.w &&
        later.w - request.w <= healWindowMs &&
        later.host === request.host &&
        later.path === request.path &&
        (later.status ?? 0) >= 200 &&
        (later.status ?? 0) < 300,
    );
    if (!healed) reading.refusedUnhealed += 1;
  }
  return reading;
}

// ------------------------------------------------------------------- clock

export interface ClockReading {
  /** Wall seconds in which play was wanted (not paused, not ended). */
  wantedS: number;
  /** Seconds the playhead advanced in that time. */
  playedS: number;
  /** playedS / wantedS, at speed 1 close to 1 when nothing stood. */
  ratio: number | null;
  /**
   * playedS per wall second of the whole period, whatever the player did in
   * it: a player that went away, paused by itself or stood through a time
   * without readings has a low ratio here, and a ratio of 1 above.
   */
  wallRatio: number | null;
  /** Wall seconds the playhead stood although play was wanted. */
  stoodS: number;
  longestStandS: number;
  /** Longest time the playhead moved and no frame was drawn: a frozen picture. */
  longestNoFrameS: number;
  /** Frames drawn in that time. */
  frames: number;
  decoded: number;
  dropped: number;
}

/**
 * How the clock ran between two wall times. A time without readings is
 * counted like any other step: a playhead that did not move in it stood.
 */
export function readClock(
  samples: Sample[],
  fromW: number,
  toW: number,
): ClockReading {
  let wantedMs = 0;
  let played = 0;
  let stoodMs = 0;
  let stand = 0;
  let longestStand = 0;
  let noFrame = 0;
  let longestNoFrame = 0;
  let frames = 0;
  let decoded = 0;
  let dropped = 0;
  let previous: Sample | null = null;
  for (const sample of samples) {
    if (sample.w < fromW || sample.w > toW || !sample.video) continue;
    if (previous && previous.doc === sample.doc && previous.id === sample.id) {
      const dt = sample.w - previous.w;
      const step = (sample.ct ?? 0) - (previous.ct ?? 0);
      const drawn = Math.max(0, (sample.frames ?? 0) - (previous.frames ?? 0));
      frames += drawn;
      // Also one drawn in a pause ends a freeze.
      if (drawn > 0) noFrame = 0;
      decoded += Math.max(0, (sample.decoded ?? 0) - (previous.decoded ?? 0));
      dropped += Math.max(0, (sample.dropped ?? 0) - (previous.dropped ?? 0));
      const wanted = !previous.paused && !sample.paused && !sample.ended;
      if (wanted) {
        wantedMs += dt;
        const rate = Math.max(sample.rate ?? 1, 1);
        if (step > 0.001) {
          played += Math.min(step, (dt / 1000) * rate + 0.5);
          // A long step in which the playhead moved only a little: it stood
          // for the rest (no readings came in between to show it).
          const short = dt - (step / rate) * 1000;
          if (short > 1_000) {
            stoodMs += short;
            stand += short;
          }
          longestStand = Math.max(longestStand, stand);
          stand = 0;
          // At most half a second a step: while the page is too busy to
          // take readings it counts no frames either, though they are drawn.
          if (drawn === 0) noFrame += Math.min(dt, 500);
          longestNoFrame = Math.max(longestNoFrame, noFrame);
        } else {
          stoodMs += dt;
          stand += dt;
        }
      } else {
        longestStand = Math.max(longestStand, stand);
        stand = 0;
      }
    } else {
      noFrame = 0;
    }
    previous = sample;
  }
  longestStand = Math.max(longestStand, stand);
  return {
    wantedS: seconds(wantedMs),
    playedS: round(played),
    ratio: wantedMs >= 1_000 ? round(played / (wantedMs / 1000)) : null,
    wallRatio:
      Number.isFinite(toW - fromW) && toW - fromW >= 1_000
        ? round(played / ((toW - fromW) / 1000))
        : null,
    stoodS: seconds(stoodMs),
    longestStandS: seconds(longestStand),
    longestNoFrameS: seconds(longestNoFrame),
    frames,
    decoded,
    dropped,
  };
}

/**
 * Frames per second the playhead moved, counted two ways. `callbacks`: the
 * page's own callbacks for a drawn frame, of which a busy page skips many
 * (12 to 18 a second were counted for a video that showed 30). `shown`:
 * frames the browser decoded and did not drop, which is what reached the
 * screen. `null`: the playhead did not move, or the browser gave no count.
 */
export function framesPerPlayedS(clock: ClockReading): {
  callbacks: number | null;
  shown: number | null;
} {
  const perS = (frames: number) =>
    clock.playedS > 0 ? round(frames / clock.playedS, 1) : null;
  return {
    callbacks: perS(clock.frames),
    shown: clock.decoded > 0 ? perS(clock.decoded - clock.dropped) : null,
  };
}

/** Wall time of the first reading at or after `fromW` that shows a picture. */
export function firstPictureAt(
  samples: Sample[],
  fromW: number,
  path?: string,
): number | null {
  const sample = samples.find(
    (s) =>
      s.w >= fromW && (path === undefined || s.path === path) && hasPicture(s),
  );
  return sample ? sample.w : null;
}

/**
 * Wall time at which the playhead first moves at or after `fromW`: the later
 * of two readings on the same element, both not paused, with the playhead
 * ahead by a normal step.
 */
export function clockMovesAt(
  samples: Sample[],
  fromW: number,
  path?: string,
): number | null {
  let previous: Sample | null = null;
  for (const sample of samples) {
    if (sample.w < fromW || !sample.video) continue;
    if (path !== undefined && sample.path !== path) {
      previous = null;
      continue;
    }
    if (
      previous &&
      previous.doc === sample.doc &&
      previous.id === sample.id &&
      !sample.paused &&
      !sample.seeking &&
      hasPicture(sample)
    ) {
      const step = (sample.ct ?? 0) - (previous.ct ?? 0);
      const wallS = (sample.w - previous.w) / 1000;
      if (step > 0.02 && step <= wallS * Math.max(sample.rate ?? 1, 1) + 0.5) {
        return sample.w;
      }
    }
    previous = sample;
  }
  return null;
}

/**
 * When the picture of a lesson opened by a click is there: the first reading
 * with a picture after the old picture went away or the video element was
 * swapped. When neither is seen (the swap fell between two readings), the
 * first frame the page reported for a main video after the click.
 */
export function pictureAfterChange(
  recording: Pick<Recording, "samples" | "events">,
  clickW: number,
  path: string,
): number | null {
  const seen = changedPictureAt(recording.samples, clickW, path);
  if (seen !== null) return seen;
  // Not before the page is the lesson's: a reload of the old lesson that
  // ends after the click draws a first frame too.
  const onPage =
    recording.samples.find((s) => s.w >= clickW && s.path === path)?.w ??
    Infinity;
  const frame = recording.events.find(
    (event) =>
      event.kind === "first-frame" && !event.standby && event.w >= onPage,
  );
  return frame ? frame.w : null;
}

// ------------------------------------------------------------------ quality

export interface HeightStep {
  w: number;
  height: number;
}

/** The heights of the picture, in order, each with the time it began. */
export function pictureHeights(samples: Sample[], fromW = 0): HeightStep[] {
  const steps: HeightStep[] = [];
  for (const sample of samples) {
    if (sample.w < fromW || !hasPicture(sample)) continue;
    if (steps.at(-1)?.height !== sample.h) {
      steps.push({ w: sample.w, height: sample.h ?? 0 });
    }
  }
  return steps;
}

/** The heights the player chose, in order (from the player library). */
export function trackHeights(samples: Sample[], fromW = 0): HeightStep[] {
  const steps: HeightStep[] = [];
  for (const sample of samples) {
    if (sample.w < fromW || !sample.track) continue;
    if (steps.at(-1)?.height !== sample.track.height) {
      steps.push({ w: sample.w, height: sample.track.height });
    }
  }
  return steps;
}

/**
 * Lines of height the player went below `before` from `fromW` on. `null`
 * when it said nothing of its track after `restW`, when the last resume was
 * over: that is not "none lost".
 */
export function heightLost(
  before: TrackReading,
  samples: Sample[],
  fromW: number,
  restW: number,
): number | null {
  if (trackHeights(samples, restW).length === 0) return null;
  const heights = trackHeights(samples, fromW).map((step) => step.height);
  return before.height - Math.min(before.height, ...heights);
}

/**
 * How many readings of the track were not of `codec` ("avc1"). `null` when
 * the player never said what it plays: that is not "all of them were".
 */
export function countTracksNot(
  samples: Sample[],
  codec: string,
): number | null {
  const codecs = samples.flatMap((s) => (s.track ? [s.track.codec] : []));
  return codecs.length ? codecs.filter((c) => c !== codec).length : null;
}

/** The codecs the player chose, in order ("av01", "avc1", ...). */
export function trackCodecs(samples: Sample[]): string[] {
  const codecs: string[] = [];
  for (const sample of samples) {
    const codec = sample.track?.codec;
    if (codec && codecs.at(-1) !== codec) codecs.push(codec);
  }
  return codecs;
}

/**
 * Wall time from which the chosen track is at least `height`, at or after
 * `fromW` (null when it never is).
 */
export function trackReachesAt(
  samples: Sample[],
  fromW: number,
  height: number,
): number | null {
  const sample = samples.find(
    (s) => s.w >= fromW && s.track !== undefined && s.track.height >= height,
  );
  return sample ? sample.w : null;
}

export const secondsBetween = (
  fromW: number | null | undefined,
  toW: number | null | undefined,
): number | null =>
  fromW == null || toW == null ? null : round((toW - fromW) / 1000);

// ------------------------------------------------- which lesson is shown

/**
 * The lesson file of each reading (`TrackReading.asset`). The player says
 * it once a second; a video element keeps its file until it says another.
 */
function fileOfReadings(samples: Sample[]): (number | undefined)[] {
  const known = new Map<string, number>();
  return samples.map((sample) => {
    const key = `${sample.doc}:${sample.id}`;
    const file = sample.file ?? sample.track?.asset;
    if (file !== undefined) known.set(key, file);
    return sample.video ? known.get(key) : undefined;
  });
}

const fileBefore = (
  samples: Sample[],
  files: (number | undefined)[],
  w: number,
): number | undefined =>
  files[samples.findLastIndex((s, i) => s.w < w && files[i] !== undefined)];

/**
 * Seconds in which the page is the new lesson's (`path`) and a picture
 * shows from the file that played before the click at `clickW`: the old
 * lesson's picture over the new one. `null` when the player never said
 * which file it plays.
 */
export function oldLessonPictureS(
  samples: Sample[],
  clickW: number,
  path: string,
): number | null {
  const files = fileOfReadings(samples);
  const before = fileBefore(samples, files, clickW);
  if (before === undefined) return null;
  let ms = 0;
  samples.forEach((sample, index) => {
    const previous = samples[index - 1];
    if (
      previous &&
      previous.w >= clickW &&
      previous.doc === sample.doc &&
      previous.path === path &&
      hasPicture(previous) &&
      files[index - 1] === before
    ) {
      ms += Math.min(sample.w - previous.w, 1_500);
    }
  });
  return seconds(ms);
}

/**
 * The first reading after a click at `clickW` in which the page is another
 * lesson's than before it (null: the page never changed).
 */
export function pageChangedAt(
  samples: Sample[],
  clickW: number,
): number | null {
  const from = samples.findLast((s) => s.w < clickW)?.path;
  return samples.find((s) => s.w >= clickW && s.path !== from)?.w ?? null;
}

/**
 * A main video drew a frame between two wall times: a first frame after a
 * load, or its count of drawn frames went up. A reload that drew one is
 * over: a click after it tests an ordinary lesson change, not a change
 * while the same lesson loads again.
 */
export function frameDrawnBetween(
  samples: Sample[],
  events: PageEvent[],
  fromW: number,
  toW: number,
): boolean {
  const within = (w: number) => w >= fromW && w <= toW;
  if (
    events.some((e) => e.kind === "first-frame" && !e.standby && within(e.w))
  ) {
    return true;
  }
  return samples.some((sample, index) => {
    const previous = samples[index - 1];
    return (
      previous !== undefined &&
      within(previous.w) &&
      within(sample.w) &&
      previous.doc === sample.doc &&
      previous.id === sample.id &&
      (sample.frames ?? 0) > (previous.frames ?? 0)
    );
  });
}

/** The playhead of the first reading with a picture: where a lesson starts. */
export function startsAtS(
  samples: Sample[],
  fromW: number,
  path?: string,
): number | null {
  const first = samples.find(
    (s) =>
      s.w >= fromW && (path === undefined || s.path === path) && hasPicture(s),
  );
  return first?.ct === undefined ? null : round(first.ct);
}

// -------------------------------------------- a reload of the same lesson

export interface ReloadReading {
  /** Reloads of a lesson in its page (see countLessonReloads). */
  count: number;
  /** Wall time of the first one. */
  reloadW: number;
  /** When the playhead moved again (null: it never did). */
  movingAt: number | null;
  /** How far from the place before the reload play went on, in seconds. */
  placeOffS: number | null;
  /** Seconds without a picture around the reload, loader or not. */
  noPictureS: number;
}

/** The first reload of a lesson the player had already loaded, or null. */
export function readReload(
  samples: Sample[],
  events: PageEvent[],
  /** Only a reload from this wall time on (the damage was asked for then). */
  fromW = 0,
): ReloadReading | null {
  const seen = new Set<string>();
  const reload = events.find((event) => {
    if (event.kind !== "mark" || event.name !== "shaka-load") return false;
    const key = `${event.doc}:${JSON.stringify(event.detail)}`;
    if (seen.has(key)) return event.w >= fromW;
    seen.add(key);
    return false;
  });
  if (!reload) return null;
  // The playhead holds its place while the lesson waits for the piece.
  const before = samples.findLast(
    (s) => s.w < reload.w && s.video && s.ct !== undefined,
  );
  const movingAt = clockMovesAt(samples, reload.w);
  const after = samples.find((s) => s.w === movingAt);
  const dark = samples.find((s) => s.w >= reload.w - 2_000 && !hasPicture(s));
  const back = dark
    ? samples.find((s) => s.w > dark.w && hasPicture(s))
    : undefined;
  return {
    count: countLessonReloads(events),
    reloadW: reload.w,
    movingAt,
    placeOffS:
      before?.ct === undefined || after?.ct === undefined
        ? null
        : round(Math.abs(after.ct - before.ct)),
    noPictureS: dark
      ? seconds((back?.w ?? samples.at(-1)?.w ?? dark.w) - dark.w)
      : 0,
  };
}

/**
 * The reload a player makes to go back up in quality once the damaged part
 * is behind it (`decode-recovery`, step "back-up", in the same half second
 * as the load), or null. It comes on top of the reload that repaired the
 * damage. Marked without a load (the quality changes in place) it is none.
 */
export function readBackUpReload(
  samples: Sample[],
  events: PageEvent[],
): ReloadReading | null {
  const mark = events.find(
    (event) =>
      event.kind === "mark" &&
      event.name === "decode-recovery" &&
      (event.detail as { step?: unknown } | null)?.step === "back-up",
  );
  if (!mark) return null;
  const reload = readReload(samples, events, mark.w - 500);
  return reload && reload.reloadW <= mark.w + 500 ? reload : null;
}

/**
 * Seconds from the player's own mark that it gives up (`decode-recovery`,
 * step "error-screen") to the first reading with its error message on
 * screen; 0 when the message was up already. `null` without the mark or
 * without the message: a player that has decided to show an error and
 * shows a still picture instead has a long time here, or none.
 */
export function errorMessageAfterMarkS(
  samples: Sample[],
  events: PageEvent[],
  fromW: number,
): number | null {
  const mark = events.find(
    (event) =>
      event.w >= fromW &&
      event.kind === "mark" &&
      event.name === "decode-recovery" &&
      (event.detail as { step?: unknown } | null)?.step === "error-screen",
  );
  const shown = samples.find((s) => s.w >= fromW && s.error === true);
  if (!mark || !shown) return null;
  return Math.max(0, seconds(shown.w - mark.w));
}

export interface SoundReading {
  /** Bytes of sound decoded from `fromW` on. */
  bytes: number;
  /** Readings with the sound muted or its volume at zero. */
  silentReadings: number;
  /**
   * How far the latest drawn frame is behind the playhead while it plays,
   * in seconds (the middle value: one late frame is not "apart").
   */
  pictureBehindS: number;
}

export function readSound(samples: Sample[], fromW: number): SoundReading {
  let bytes = 0;
  let silentReadings = 0;
  const behind: number[] = [];
  let previous: Sample | null = null;
  for (const sample of samples) {
    if (sample.w < fromW || !sample.video) continue;
    if (sample.muted === true || sample.volume === 0) silentReadings += 1;
    if (previous && previous.doc === sample.doc && previous.id === sample.id) {
      bytes += Math.max(
        0,
        (sample.audioBytes ?? 0) - (previous.audioBytes ?? 0),
      );
      const moved = (sample.ct ?? 0) - (previous.ct ?? 0) > 0.001;
      if (moved && !sample.seeking && sample.frameT !== undefined) {
        behind.push((sample.ct ?? 0) - sample.frameT);
      }
    }
    previous = sample;
  }
  behind.sort((a, b) => a - b);
  return {
    bytes,
    silentReadings,
    pictureBehindS: round(behind[Math.floor(behind.length / 2)] ?? 0),
  };
}

// ------------------------------------------------------------ screenshots

export interface LooksReading {
  count: number;
  /** Seconds the player area showed mostly the green, the blue ground. */
  greenS: number;
  blueS: number;
  /** Seconds it was nearly all black. */
  darkS: number;
}

/** What the screenshots between two wall times showed, and for how long. */
export function readLooks(
  looks: Look[],
  fromW: number,
  toW: number,
): LooksReading {
  const within = looks.filter((look) => look.w >= fromW && look.w <= toW);
  const ms = { green: 0, blue: 0, dark: 0 };
  within.forEach((look, index) => {
    const next = within[index + 1];
    if (!next) return;
    const dt = Math.min(next.w - look.w, 1_000);
    if (look.green > 0.5) ms.green += dt;
    else if (look.blue > 0.5) ms.blue += dt;
    else if (look.dark > 0.8) ms.dark += dt;
  });
  return {
    count: within.length,
    greenS: seconds(ms.green),
    blueS: seconds(ms.blue),
    darkS: seconds(ms.dark),
  };
}

export interface PictureTimeReading {
  /** Screenshots whose lesson time could be read. */
  read: number;
  /** Screenshots that did not show the lesson's picture at all. */
  unread: number;
  /**
   * The furthest a screenshot's lesson time was from where the lesson was,
   * in seconds (null: none could be compared).
   */
  offS: number | null;
}

/**
 * Holds the lesson time read from each screenshot taken between two wall
 * times (`Look.t`) against where the lesson was: the playhead while the
 * screenshot was taken, or the fixed `place` (the still picture of a
 * reload has to be of the place before it). This tells a still picture
 * from the running video, which a colour cannot.
 *
 * The pattern repeats every eight seconds: a picture of a place a multiple
 * of eight seconds away is not seen.
 */
export function readPictureTime(
  looks: Look[],
  samples: Sample[],
  fromW: number,
  toW: number,
  place?: number,
): PictureTimeReading {
  const playhead = samples.filter((s) => s.video && s.ct !== undefined);
  const reading: PictureTimeReading = { read: 0, unread: 0, offS: null };
  for (const look of looks) {
    const doneW = look.w + (look.ms ?? 0);
    if (look.w < fromW || doneW > toW) continue;
    if (look.t === undefined) {
      reading.unread += 1;
      continue;
    }
    const from = place ?? playhead.findLast((s) => s.w <= look.w)?.ct;
    const to = place ?? playhead.find((s) => s.w >= doneW)?.ct;
    if (from === undefined || to === undefined) continue;
    const span = Math.abs(to - from);
    const turn = PATTERN_REPEATS_S;
    const ahead = (((look.t - Math.min(from, to)) % turn) + turn) % turn;
    const off = ahead <= span ? 0 : Math.min(ahead - span, turn - ahead);
    reading.read += 1;
    reading.offS = Math.max(reading.offS ?? 0, round(off));
  }
  return reading;
}

/**
 * A picture on screen while the same lesson loads again has to be the one
 * that was there before: the furthest any was from it, in seconds of
 * lesson time (`offS`; null when the reload showed no picture, as today's
 * does, or none was seen before it).
 *
 * "Before" is the last screenshot finished before the reload at `reloadW`,
 * not the playhead: after a seek the picture on screen is still the one
 * from before the seek. The reload's own time ends with the first frame of
 * the video loaded again (`untilW` at the latest): from there on the new
 * picture is right. It can be on screen a moment before that frame is told,
 * so a picture of `backT`, where the lesson goes on, is right too.
 */
export function readStillPicture(
  looks: Look[],
  events: PageEvent[],
  reloadW: number,
  untilW: number,
  backT?: number,
): PictureTimeReading & { beforeT: number | null } {
  const beforeT =
    looks.findLast(
      (look) => look.w + (look.ms ?? 0) < reloadW && look.t !== undefined,
    )?.t ?? null;
  const frameW = events.find(
    (e) => e.kind === "first-frame" && !e.standby && e.w > reloadW,
  )?.w;
  const toW = Math.min(frameW ?? untilW, untilW);
  const reading: PictureTimeReading = { read: 0, unread: 0, offS: null };
  if (beforeT === null) return { ...reading, beforeT };
  for (const look of looks) {
    const old = readPictureTime([look], [], reloadW, toW, beforeT);
    const back = readPictureTime([look], [], reloadW, toW, backT ?? beforeT);
    reading.read += old.read;
    reading.unread += old.unread;
    if (old.offS === null || back.offS === null) continue;
    reading.offS = Math.max(reading.offS ?? 0, Math.min(old.offS, back.offS));
  }
  return { ...reading, beforeT };
}

/** The same for each reload of a run: the furthest any picture was off. */
export function readStillsOfReloads(
  looks: Look[],
  events: PageEvent[],
  reloads: { reloadW: number; movingAt: number | null; backT?: number }[],
): number | null {
  const offs = reloads
    .map(
      ({ reloadW, movingAt, backT }) =>
        readStillPicture(looks, events, reloadW, movingAt ?? Infinity, backT)
          .offS,
    )
    .filter((offS) => offS !== null);
  return offs.length ? Math.max(...offs) : null;
}

/** A message is on screen: the player's error message or the page's notice. */
export const showsMessage = (sample: Sample | undefined): boolean =>
  sample?.error === true || Boolean(sample?.notice);

/**
 * Since when the message that is up at the end has been up without a
 * break (null: none is up at the end). A message that flashes for half a
 * second under a loader that then turns for good has told nobody anything.
 */
export function lastingMessageAt(
  samples: Sample[],
  fromW: number,
): number | null {
  let since: number | null = null;
  for (const sample of samples) {
    if (sample.w < fromW) continue;
    if (!showsMessage(sample)) since = null;
    else since ??= sample.w;
  }
  return since;
}

/**
 * Screenshots of the first lesson's picture begun a quarter of a second or
 * more after `fromW` (a message came up then, or the page became another
 * lesson's): each one is the old picture where it must not be. A
 * screenshot's time is written down before it is taken, so none of these
 * shows anything older than `fromW`.
 */
export const oldPictureLooksFrom = (looks: Look[], fromW: number): number =>
  looks.filter((look) => look.w >= fromW + 250 && look.green > 0.5).length;

/**
 * The longest time without a screenshot between two wall times, in seconds:
 * what was on screen in it, nobody saw.
 */
export function longestLookGapS(
  looks: Look[],
  fromW: number,
  toW: number,
): number {
  let longest = 0;
  let previous = fromW;
  for (const look of looks) {
    if (look.w < fromW || look.w > toW) continue;
    longest = Math.max(longest, look.w - previous);
    previous = look.w;
  }
  return seconds(Math.max(longest, toW - previous));
}

/** What the player said it plays, from `fromW` on, in order. */
export const tracksSince = (samples: Sample[], fromW: number): TrackReading[] =>
  samples.flatMap((s) => (s.w >= fromW && s.track ? [s.track] : []));

// ------------------------------------------- did a case reach its state?

/**
 * `caseReady` of the cases that test a state: without it a case that never
 * got there would be green, or its failure excused as a known fault.
 */
export const ready = {
  /**
   * Lesson change: the player loaded another lesson than the one before
   * the click. With `hoverW` (the pointer came to rest on the row then):
   * the hover also started a preparation, and the load may have come with
   * it. Without that, lesson A's own video playing on under lesson B's
   * address would pass.
   */
  lessonChange(
    events: PageEvent[],
    clickW: number,
    hoverW?: number,
    /** The clicked lesson's number, where the player's ids end in one. */
    lessonNumber?: number,
  ): boolean {
    const fromW = hoverW ?? clickW;
    const marks = events.filter((event) => event.kind === "mark");
    const loads = marks.filter((event) => event.name === "shaka-load");
    const id = (event?: PageEvent) =>
      JSON.stringify((event?.detail as { id?: unknown } | null)?.id);
    const before = loads.findLast((event) => event.w < fromW);
    return (
      before !== undefined &&
      loads.some((event) => {
        if (event.w < fromW || id(event) === id(before)) return false;
        // "<course>-lesson-4" after a click on lesson 3 is the wrong lesson.
        const numbered = /(?:lesson|lecture)-(\d+)"/u.exec(
          id(event) ?? "",
        )?.[1];
        return (
          lessonNumber === undefined ||
          numbered === undefined ||
          Number(numbered) === lessonNumber
        );
      }) &&
      // Only the player's own mark for it: "shaka-preload-started" is
      // written on a plain click too.
      (hoverW === undefined ||
        marks.some(
          (event) => event.w >= hoverW && event.name === "standby-prepare",
        ))
    );
  },

  /**
   * After the click a picture shows on the new lesson's page that comes
   * from another file than the one before. The load mark is written before
   * anything is loaded, so it proves nothing about what is on screen.
   */
  otherLessonPlays(samples: Sample[], clickW: number, path: string): boolean {
    const files = fileOfReadings(samples);
    const before = fileBefore(samples, files, clickW);
    return (
      before !== undefined &&
      samples.some((sample, index) => {
        const file = files[index];
        return (
          sample.w >= clickW &&
          sample.path === path &&
          hasPicture(sample) &&
          file !== undefined &&
          file !== before
        );
      })
    );
  },

  /**
   * Line cut: the playhead stands where the test put it, on an empty
   * buffer, with play wanted.
   */
  lineCut(samples: Sample[], target: number): boolean {
    const last = samples.at(-1);
    if (!last?.video || last.ct === undefined || last.paused) return false;
    const earlier = samples.findLast((s) => s.w <= last.w - 2_000);
    return (
      Math.abs(last.ct - target) <= 2 &&
      (last.ahead ?? 0) < 1 &&
      earlier?.video === true &&
      Math.abs((earlier.ct ?? -1) - last.ct) < 0.1
    );
  },

  /** HLS pick: an HLS lesson, and the player went to 360p by the pick. */
  hlsPick(
    before: TrackReading | null,
    picked: boolean,
    after: TrackReading[],
  ): boolean {
    return (
      picked &&
      before !== null &&
      /hls/iu.test(before.manifest) &&
      after.some((track) => track.height <= 360 && !track.auto)
    );
  },

  /**
   * Pause cycles: the lesson played 1080p, its full quality, and the main
   * video really paused and played three times since `fromW`.
   */
  pauseCycles(
    before: TrackReading | null,
    events: PageEvent[],
    fromW: number,
  ): boolean {
    const count = (name: string) =>
      events.filter(
        (event) =>
          event.kind === "media" &&
          event.name === name &&
          !event.standby &&
          event.w >= fromW,
      ).length;
    return (
      before !== null &&
      before.height >= before.top &&
      before.height >= 1080 &&
      count("pause") >= 3 &&
      count("play") >= 3
    );
  },

  /**
   * Pick, then Auto: full quality before the pick, 360p by hand after it,
   * and Auto on again after the second pick.
   */
  pickThenAuto(
    before: TrackReading | null,
    afterPick: TrackReading | null,
    afterAuto: TrackReading[],
  ): boolean {
    return (
      before !== null &&
      afterPick !== null &&
      before.height >= before.top &&
      afterPick.height <= 360 &&
      !afterPick.auto &&
      afterAuto.some((track) => track.auto)
    );
  },
};

// ------------------------------------------------------------ every case

/**
 * The numbers every case reports. A counter is `null` (not measured, which
 * fails its limit) when the run saw nothing it could have counted: no page
 * load, no load mark of the player, no lesson file. Zero has to mean
 * "looked, and found none".
 */
export function commonMetrics(recording: Recording): Metrics {
  const black = blackWithoutLoader(recording.samples);
  const requests = readRequests(recording.requests);
  const { events } = recording;
  const pageSeen = events.some((event) => event.kind === "doc");
  const playerSeen = countMarks(events, "shaka-load") > 0;
  return {
    pageReloads: pageSeen ? countPageReloads(events) : null,
    lessonReloads: playerSeen ? countLessonReloads(events) : null,
    playheadJumps: findJumps(recording.samples, recording.actions).length,
    blackNoLoaderOverS: black.overS,
    blackNoLoaderLongestS: black.longestS,
    blackAfterLoaderS: black.afterLoaderS,
    longestReadingGapS: longestReadingGapS(recording.samples),
    refused: requests.refused,
    refusedUnhealed: requests.media ? requests.refusedUnhealed : null,
    piecesWithoutToken: requests.withoutToken,
    refusedWithoutToken: requests.refusedWithoutToken,
    requestsFailed: requests.failed,
    serverErrors: requests.serverErrors,
    qualityStepsDown: playerSeen
      ? countMarks(events, "auto-quality-step-down")
      : null,
    frozenPictureS: readClock(recording.samples, 0, Infinity).longestNoFrameS,
    // The player's error message is up as the case ends.
    errorOnScreen: recording.samples.at(-1)?.error ? 1 : 0,
    // A nudge means the player found itself stalled.
    watchdogNudges: countMarks(events, "watchdog"),
    playerErrors: recording.events.filter((e) => e.kind === "player-error")
      .length,
  };
}
