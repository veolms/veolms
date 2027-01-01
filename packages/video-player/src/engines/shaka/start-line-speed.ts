/**
 * The line's real speed at a lesson's start, from the first big request.
 *
 * Shaka times every piece to learn the line's speed, and takes one read from
 * the browser's own cache for a line of hundreds of megabits. A lesson opened
 * again so asks for the top quality after its first cached piece: right on a
 * fast line, and the reason it is sharp at once, but on a slow line the video
 * stopped until that piece had come (up to 7 of the first 10 s, veolms#92).
 *
 * The request is still made. Its own bytes tell the speed within half a
 * second, and when the piece would come after the video held has run out, the
 * chooser is asked again with that speed. Shaka then drops the piece for a
 * smaller one (`shouldAbortCurrentRequest_`, corrected in our Shaka patch).
 */

/** Of Shaka's quality chooser (`SimpleAbrManager`), what is used here. */
export interface QualityChooserLike {
  chooseVariant(preferFastSwitching?: boolean): unknown;
  getBandwidthEstimate(): number;
  playbackRateChanged(rate: number): void;
  segmentDownloaded(
    ms: number,
    bytes: number,
    allowSwitch: boolean,
    request?: SegmentRequestLike,
    context?: SegmentContextLike,
  ): void;
  setMediaElement(media: HTMLMediaElement): void;
  trySuggestStreams(): void;
}

interface SegmentRequestLike {
  uris?: string[];
  requestStartTime?: number | null;
  contentType?: string | null;
}

interface SegmentContextLike {
  stream?: { bandwidth?: number } | null;
  segment?: { startTime: number; endTime: number } | null;
}

/** Shaka leaves out a piece that came in faster (`abr.cacheLoadThreshold`). */
const SHAKA_COUNTS_MS = 5;
/** And a report with fewer bytes (`abr.advanced.minBytes`). */
const SHAKA_COUNTS_BYTES = 16_000;
/** This much time with bytes coming in gives a speed to go by. */
const MEASURED_ENOUGH_MS = 400;
/** After this much of it Shaka's own measuring has forgotten the cache. */
const SHAKA_KNOWS_MS = 10_000;
/** A piece must be there this long before the video held runs out. */
const IN_TIME_SECONDS = 0.5;
/** Shaka keeps a quality up to this share of the line's speed. */
const CARRIES = 0.95;
/** Shaka goes up to a quality within this share of the line's speed. */
const GOES_UP = 0.85;
/** Newest bytes this much faster than the rest: the line still speeds up. */
const SPEEDING_UP = 1.25;

/**
 * Whether the browser answered this request from its own cache, going by its
 * own timing of it: a size, and nothing transferred. No size either means
 * the server does not allow the timing to be read: not known, so false.
 */
function cameFromBrowserCache(request: SegmentRequestLike | undefined) {
  if (!request?.uris || !request.requestStartTime) return false;
  // Older entries are earlier fetches of the same piece. 5 ms: clock grain.
  const askedAt =
    performance.now() - (Date.now() - request.requestStartTime) - 5;
  return request.uris.some((uri) => {
    const timing = performance.getEntriesByName(uri, "resource").at(-1) as
      PerformanceResourceTiming | undefined;
    return (
      timing !== undefined &&
      timing.startTime >= askedAt &&
      timing.transferSize === 0 &&
      timing.encodedBodySize > 0
    );
  });
}

/** Seconds of video held from the playhead on. */
function heldSeconds(media: HTMLMediaElement | null): number {
  if (!media) return 0;
  const { buffered, currentTime } = media;
  for (let index = 0; index < buffered.length; index += 1) {
    // A start a hair after the playhead is the playhead's own piece.
    if (
      buffered.start(index) <= currentTime + 0.1 &&
      buffered.end(index) > currentTime
    ) {
      return buffered.end(index) - currentTime;
    }
  }
  return 0;
}

export function measureLineAtStart(chooser: QualityChooserLike): void {
  const chooseVariant = chooser.chooseVariant.bind(chooser);
  const estimate = chooser.getBandwidthEstimate.bind(chooser);
  const segmentDownloaded = chooser.segmentDownloaded.bind(chooser);
  const setMediaElement = chooser.setMediaElement.bind(chooser);
  const playbackRateChanged = chooser.playbackRateChanged.bind(chooser);

  let media: HTMLMediaElement | null = null;
  /** Kept here: the video's own is 0 while Shaka waits for a piece. */
  let rate = 1;
  /** The speed was taken from the cache, so it is a guess. */
  let guessed = false;
  /** The guess proved too high: the line's own speed counts. */
  let corrected = false;
  /** Bandwidth of the quality given up for it; 0 once asked for again. */
  let givenUp = 0;
  let bytes = 0;
  let ms = 0;
  /** Length of the piece that came too late; 0 while none does. */
  let pieceSeconds = 0;
  let choosing = false;
  /** Shaka has the line's own speed, and keeps it for the next lesson. */
  let lineKnown = false;
  let requests = new WeakMap<
    SegmentRequestLike,
    { startedAt: number | null | undefined; bytes: number; tooLate: boolean }
  >();
  const lineSpeed = () => (bytes * 8000) / ms;

  chooser.setMediaElement = (element) => {
    media = element;
    rate = element?.playbackRate || 1;
    guessed = corrected = false;
    givenUp = bytes = ms = pieceSeconds = 0;
    requests = new WeakMap();
    setMediaElement(element);
  };

  chooser.playbackRateChanged = (newRate) => {
    rate = Math.abs(newRate) || 1;
    playbackRateChanged(newRate);
  };

  chooser.getBandwidthEstimate = () => {
    if (!corrected || ms >= SHAKA_KNOWS_MS) return estimate();
    const line = Math.min(estimate(), lineSpeed());
    if (!choosing || pieceSeconds === 0) return line;
    // A piece must arrive within what is held, not within its own length.
    const share = (heldSeconds(media) / rate - IN_TIME_SECONDS) / pieceSeconds;
    return line * Math.min(1, Math.max(0, share));
  };

  chooser.chooseVariant = (preferFastSwitching) => {
    choosing = true;
    try {
      return chooseVariant(preferFastSwitching);
    } finally {
      choosing = false;
    }
  };

  /** Whether the piece under way will come after the video held runs out. */
  const comesTooLate = (
    request: SegmentRequestLike,
    context: SegmentContextLike | undefined,
    reportMs: number,
    reportBytes: number,
  ): boolean => {
    const known = requests.get(request);
    // Shaka asks again for a piece that broke off with the same request.
    const startedAt = request.requestStartTime;
    if (!known || known.startedAt !== startedAt) {
      // A request's first report holds its wait for the first byte, so it
      // counts only when even with that it is faster: a line that has become
      // fast brings a small piece in this one report.
      if (corrected && (reportBytes * 8000) / reportMs > lineSpeed()) {
        bytes += reportBytes;
        ms += reportMs;
      }
      requests.set(request, { startedAt, bytes: reportBytes, tooLate: false });
      return false;
    }
    known.bytes += reportBytes;
    bytes += reportBytes;
    ms += reportMs;
    const bandwidth = context?.stream?.bandwidth;
    const segment = context?.segment;
    if (!bandwidth || !segment || known.tooLate) return false;
    if (ms < MEASURED_ENOUGH_MS) return false;
    // The line carries this quality, however little is held just now.
    if (lineSpeed() * CARRIES >= bandwidth) return false;
    const newest = (reportBytes * 8000) / reportMs;
    if (newest > lineSpeed() * SPEEDING_UP) return false;
    const held = heldSeconds(media);
    // Nothing held: nothing is playing that could stop.
    if (held <= IN_TIME_SECONDS) return false;
    const seconds = segment.endTime - segment.startTime;
    const left = bandwidth * seconds - known.bytes * 8;
    known.tooLate = left / lineSpeed() > held / rate - IN_TIME_SECONDS;
    if (known.tooLate) {
      pieceSeconds = seconds;
      // Only the first time, so an unsteady line is not sent up and down.
      if (!corrected) givenUp = bandwidth;
    }
    return known.tooLate;
  };

  chooser.segmentDownloaded = (
    reportMs,
    reportBytes,
    allowSwitch,
    request,
    context,
  ) => {
    let tooLate = false;
    let countedMs = reportMs;
    const cached = cameFromBrowserCache(request);
    if (cached) {
      guessed = true;
      // Left out, a first piece read in 4 ms instead of 5 made the lesson
      // sharp one piece later. Only while the line is unknown, and where the
      // guess can be corrected: that takes the quality's own bandwidth.
      if (!lineKnown && context?.stream?.bandwidth) {
        countedMs = Math.max(reportMs, SHAKA_COUNTS_MS);
      }
    } else if (
      guessed &&
      request &&
      request.contentType !== "audio" &&
      reportMs > 0 &&
      ms < SHAKA_KNOWS_MS
    ) {
      tooLate = comesTooLate(request, context, reportMs, reportBytes);
    }
    lineKnown ||=
      !cached &&
      reportMs >= SHAKA_COUNTS_MS &&
      reportBytes >= SHAKA_COUNTS_BYTES;
    corrected ||= tooLate;
    segmentDownloaded(countedMs, reportBytes, allowSwitch, request, context);
    // The line got fast after all: back up once, before the buffer fills with
    // small pieces that would all be shown first.
    const carriesAgain =
      !tooLate &&
      givenUp > 0 &&
      chooser.getBandwidthEstimate() * GOES_UP >= givenUp;
    if (carriesAgain) givenUp = pieceSeconds = 0;
    // Not held back by the seconds Shaka waits between two changes.
    if (tooLate || carriesAgain) chooser.trySuggestStreams();
  };
}
