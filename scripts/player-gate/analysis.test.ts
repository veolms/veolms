import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  blackWithoutLoader,
  clockMovesAt,
  commonMetrics,
  countTracksNot,
  countLessonReloads,
  countPageReloads,
  errorMessageAfterMarkS,
  findJumps,
  frameDrawnBetween,
  framesPerPlayedS,
  heightLost,
  lastingMessageAt,
  longestReadingGapS,
  oldLessonPictureS,
  longestLookGapS,
  oldPictureLooksFrom,
  pageChangedAt,
  readLooks,
  readPictureTime,
  readBackUpReload,
  readReload,
  readSound,
  readStillPicture,
  readStillsOfReloads,
  showsMessage,
  startsAtS,
  pictureAfterChange,
  readClock,
  readRequests,
  ready,
  trackReachesAt,
} from "../../apps/web/tests/player-gate/support/analysis.ts";
import {
  emptyRecording,
  type PageEvent,
  type RecordedRequest,
  type Sample,
  type TestAction,
  type TrackReading,
} from "../../apps/web/tests/player-gate/support/types.ts";

/** A playing reading with a picture, every 100 ms from `w`. */
function playing(
  fromW: number,
  count: number,
  fromCt: number,
  more: Partial<Sample> = {},
): Sample[] {
  return Array.from({ length: count }, (_, index) => ({
    w: fromW + index * 100,
    doc: 1,
    path: "/learn/course/lecture-1",
    root: true,
    video: true,
    id: 1,
    ct: fromCt + index * 0.1,
    rs: 4,
    paused: false,
    seeking: false,
    rate: 1,
    h: 1080,
    hidden: false,
    loader: false,
    frames: index * 3,
    ...more,
  }));
}

const mark = (
  w: number,
  name: string,
  detail?: unknown,
  doc = 1,
): PageEvent => ({
  w,
  doc,
  kind: "mark",
  name,
  detail,
});

describe("playhead jumps", () => {
  it("finds none in steady play", () => {
    assert.deepEqual(findJumps(playing(0, 100, 5), []), []);
  });

  it("finds a jump ahead that no seek explains", () => {
    const samples = [...playing(0, 20, 15), ...playing(2_000, 20, 75)];
    const jumps = findJumps(samples, []);
    assert.equal(jumps.length, 1);
    assert.equal(jumps[0]?.from, 16.9);
    assert.equal(jumps[0]?.to, 75);
  });

  it("finds a jump back", () => {
    const samples = [...playing(0, 20, 60), ...playing(2_000, 20, 12)];
    assert.equal(findJumps(samples, []).length, 1);
  });

  it("does not call a step of under two seconds a jump", () => {
    const samples = [...playing(0, 20, 10), ...playing(2_000, 20, 13.8)];
    assert.deepEqual(findJumps(samples, []), []);
  });

  it("takes a seek by the test for what it is", () => {
    const samples = [...playing(0, 20, 15), ...playing(2_000, 20, 600)];
    const seek: TestAction = { w: 1_950, kind: "seek" };
    assert.deepEqual(findJumps(samples, [seek]), []);
  });

  it("is not excused by the element's own seeking event", () => {
    // The player seeks by itself when it jumps; only readings in the middle
    // of a seek are left out.
    const samples = [
      ...playing(0, 20, 15),
      ...playing(2_000, 1, 75, { seeking: true }),
      ...playing(2_100, 20, 75),
    ];
    assert.equal(findJumps(samples, []).length, 1);
  });

  it("starts anew on another lesson's page and on a page reload", () => {
    const other = { path: "/learn/course/lecture-3" };
    assert.deepEqual(
      findJumps([...playing(0, 20, 300), ...playing(2_000, 20, 0, other)], []),
      [],
    );
    assert.deepEqual(
      findJumps(
        [...playing(0, 20, 300), ...playing(2_000, 20, 0, { doc: 2 })],
        [],
      ),
      [],
    );
  });

  it("excuses the old lesson's picture going away after a lesson change", () => {
    const next = { path: "/learn/course/lecture-3" };
    const samples = [
      ...playing(0, 20, 300),
      // The address has changed, the old video is still on screen.
      ...playing(2_000, 5, 302, next),
      ...playing(2_500, 20, 0, { ...next, id: 2 }),
    ];
    const change: TestAction = { w: 1_990, kind: "lesson-change" };
    assert.deepEqual(findJumps(samples, [change]), []);
    assert.equal(findJumps(samples, []).length, 1);
  });

  it("allows for a faster playback speed", () => {
    const samples = playing(0, 40, 0, { rate: 2 }).map((sample, index) => ({
      ...sample,
      ct: index * 0.2,
    }));
    assert.deepEqual(findJumps(samples, []), []);
  });

  it("leaves out readings without data, so a reload in place is no jump", () => {
    const samples = [
      ...playing(0, 20, 24),
      ...playing(2_000, 10, 0, { rs: 0, h: 0 }),
      ...playing(3_000, 20, 25.9),
    ];
    assert.deepEqual(findJumps(samples, []), []);
  });
});

describe("playhead jumps around what the test did", () => {
  const standing = (fromW: number, count: number, ct: number) =>
    playing(fromW, count, ct, { rs: 1, seeking: true }).map((sample) => ({
      ...sample,
      ct,
    }));

  it("holds play after a seek by the test to the place of that seek", () => {
    // The line cut: the test seeks to 120, the video stands for 21 s.
    const seek: TestAction = { w: 10_000, kind: "seek", detail: "120" };
    const before = [...playing(0, 100, 0), ...standing(10_100, 210, 120)];
    assert.deepEqual(
      findJumps([...before, ...playing(31_100, 80, 120)], [seek]),
      [],
    );
    const elsewhere = findJumps(
      [...before, ...playing(31_100, 80, 900)],
      [seek],
    );
    assert.equal(elsewhere.length, 1);
    assert.equal(elsewhere[0]?.from, 120);
    assert.equal(elsewhere[0]?.to, 900);
  });

  it("leaves out readings taken before the seek landed", () => {
    const seek: TestAction = { w: 10_000, kind: "seek", detail: "120" };
    const samples = [
      ...playing(0, 100, 0),
      ...playing(10_000, 3, 10),
      ...playing(10_300, 50, 120),
    ];
    assert.deepEqual(findJumps(samples, [seek]), []);
  });

  it("does not allow for real time in which the video could not play", () => {
    // It stood without data for 30 s, then went on 25 s further ahead.
    const samples = [
      ...playing(0, 50, 0),
      ...playing(5_000, 300, 5, { rs: 1 }).map((s) => ({ ...s, ct: 5 })),
      ...playing(35_000, 50, 30),
    ];
    assert.equal(findJumps(samples, []).length, 1);
  });

  it("allows for a time without readings in which the video played on", () => {
    const samples = [...playing(0, 50, 0), ...playing(35_000, 50, 35)];
    assert.deepEqual(findJumps(samples, []), []);
  });

  it("ends the excuse of a lesson change at the new lesson's first picture", () => {
    const next = { path: "/learn/course/lecture-3", id: 2 };
    const change: TestAction = { w: 8_000, kind: "lesson-change" };
    const samples = [
      ...playing(0, 80, 300),
      ...playing(8_000, 100, 0, next),
      // Ten seconds into the new lesson it jumps.
      ...playing(18_000, 50, 100, next),
    ];
    assert.equal(findJumps(samples, [change]).length, 1);
  });
});

describe("black without a loader", () => {
  const black = { rs: 1, h: 0 };

  it("counts nothing while there is a picture", () => {
    assert.equal(blackWithoutLoader(playing(0, 50, 0)).overS, 0);
  });

  it("counts nothing while the loader is up", () => {
    const samples = playing(0, 30, 0, { ...black, loader: true });
    assert.equal(blackWithoutLoader(samples).overS, 0);
  });

  it("counts nothing while the page's opening cover is up", () => {
    const samples = playing(0, 30, 0, { ...black, opening: true });
    assert.equal(blackWithoutLoader(samples).overS, 0);
  });

  it("leaves a busy computer a second and a half for the loader", () => {
    const samples = [...playing(0, 15, 0, black), ...playing(1_500, 20, 0)];
    const reading = blackWithoutLoader(samples);
    assert.equal(reading.overS, 0);
    assert.equal(reading.longestS, 1.5);
  });

  it("tells a loader that went off too early from one that came late", () => {
    const wait = { ...black, loader: true };
    const late = [
      ...playing(0, 10, 0, black),
      ...playing(1_000, 10, 0, wait),
      ...playing(2_000, 10, 0),
    ];
    assert.equal(blackWithoutLoader(late).afterLoaderS, 0);
    const early = [
      ...playing(0, 10, 0, wait),
      ...playing(1_000, 9, 0, black),
      ...playing(1_900, 10, 0),
    ];
    assert.equal(blackWithoutLoader(early).afterLoaderS, 0.9);
    // The page was loaded again: the old page's loader does not count.
    const again = early.map((sample) =>
      sample.w < early[10]!.w ? sample : { ...sample, doc: sample.doc + 1 },
    );
    assert.equal(blackWithoutLoader(again).afterLoaderS, 0);
  });

  it("adds up the black of a loader that flashes on and off", () => {
    const flashing = [0, 500, 1_000, 1_500].flatMap((at) => [
      ...playing(at, 1, 0, { ...black, loader: true }),
      ...playing(at + 100, 4, 0, black),
    ]);
    const reading = blackWithoutLoader([...flashing, ...playing(2_000, 5, 0)]);
    assert.ok(reading.afterLoaderS >= 1.5, String(reading.afterLoaderS));
    assert.equal(reading.overS, 0);
  });

  it("counts what goes beyond that", () => {
    const samples = [
      ...playing(0, 10, 0),
      ...playing(1_000, 21, 1, black),
      ...playing(3_100, 10, 1),
    ];
    const reading = blackWithoutLoader(samples);
    assert.equal(reading.longestS, 2.1);
    assert.equal(reading.overS, 0.6);
    assert.equal(reading.stretches.length, 1);
  });

  it("counts a hidden video as black", () => {
    const samples = [
      ...playing(0, 31, 0, { hidden: true }),
      ...playing(3_100, 5, 3),
    ];
    assert.equal(blackWithoutLoader(samples).longestS, 3.1);
  });

  it("does not count the time before the player is on the page", () => {
    const samples = playing(0, 30, 0, { ...black, root: false, video: false });
    assert.equal(blackWithoutLoader(samples).overS, 0);
  });

  it("bridges a gap in the readings when it is black on both sides", () => {
    const samples = [
      ...playing(0, 3, 0, black),
      // Six seconds without a reading: the page was too busy to take one.
      ...playing(6_200, 3, 0, black),
      ...playing(6_500, 5, 0),
    ];
    const reading = blackWithoutLoader(samples);
    assert.equal(reading.longestS, 6.5);
    assert.equal(reading.overS, 5);
  });

  it("counts black that sparse readings show", () => {
    // Twenty seconds of black, a reading every 1.6 s.
    const sparse = Array.from({ length: 13 }, (_, index) =>
      playing(5_000 + index * 1_600, 1, 5, black),
    ).flat();
    const samples = [
      ...playing(0, 50, 0),
      ...sparse,
      ...playing(25_800, 50, 5),
    ];
    assert.ok(blackWithoutLoader(samples).longestS >= 19);
  });

  it("does not stretch black over a gap that ends with a picture", () => {
    const samples = [...playing(0, 3, 0, black), ...playing(6_200, 5, 0)];
    assert.equal(blackWithoutLoader(samples).longestS, 0.2);
  });

  it("reports the longest time without a reading", () => {
    const samples = [...playing(0, 3, 0), ...playing(6_200, 5, 0)];
    assert.equal(longestReadingGapS(samples), 6);
    assert.equal(longestReadingGapS([]), null);
  });
});

describe("page and lesson reloads", () => {
  const doc = (w: number, n: number): PageEvent => ({
    w,
    doc: n,
    kind: "doc",
    name: "/learn/course/lecture-1",
  });

  it("counts page loads after the first", () => {
    assert.equal(countPageReloads([doc(0, 1)]), 0);
    assert.equal(countPageReloads([doc(0, 1), doc(7_000, 2)]), 1);
    assert.equal(countPageReloads([]), 0);
  });

  it("counts a second load of the same lesson in one page", () => {
    const events = [
      mark(100, "shaka-load", { id: "lesson-1" }),
      mark(9_000, "shaka-load", { id: "lesson-1" }),
    ];
    assert.equal(countLessonReloads(events), 1);
  });

  it("does not count another lesson, or the same lesson after a page reload", () => {
    assert.equal(
      countLessonReloads([
        mark(100, "shaka-load", { id: "lesson-1" }),
        mark(9_000, "shaka-load", { id: "lesson-3" }),
      ]),
      0,
    );
    assert.equal(
      countLessonReloads([
        mark(100, "shaka-load", { id: "lesson-1" }, 1),
        mark(9_000, "shaka-load", { id: "lesson-1" }, 2),
      ]),
      0,
    );
  });
});

describe("lesson-file requests", () => {
  const piece = (
    w: number,
    status: number,
    more: Partial<RecordedRequest> = {},
  ): RecordedRequest => ({
    w,
    kind: "segment",
    host: "media.example",
    path: "/lesson/1080/seg-4.m4s",
    method: "GET",
    hasToken: true,
    status,
    ...more,
  });

  it("finds nothing wrong with served pieces", () => {
    const reading = readRequests([piece(0, 200), piece(100, 206)]);
    assert.equal(reading.media, 2);
    assert.equal(reading.refused, 0);
    assert.equal(reading.refusedUnhealed, 0);
  });

  it("takes a refusal as healed when the same file is served later", () => {
    const reading = readRequests([piece(0, 401), piece(900, 200)]);
    assert.equal(reading.refused, 1);
    assert.equal(reading.refusedUnhealed, 0);
  });

  it("counts a refusal that is never made good", () => {
    const reading = readRequests([
      piece(0, 403),
      piece(900, 200, { path: "/lesson/1080/seg-5.m4s" }),
    ]);
    assert.equal(reading.refusedUnhealed, 1);
  });

  it("does not take a retry after the heal window as a silent renewal", () => {
    const reading = readRequests([piece(0, 401), piece(45_000, 200)]);
    assert.equal(reading.refusedUnhealed, 1);
  });

  it("counts pieces asked without a token, and those refused", () => {
    const reading = readRequests([
      piece(0, 200, { hasToken: false }),
      piece(10, 401, { hasToken: false, kind: "init" }),
      // A playlist is readable without a token.
      piece(20, 200, { hasToken: false, kind: "manifest" }),
    ]);
    assert.equal(reading.withoutToken, 2);
    assert.equal(reading.refusedWithoutToken, 1);
  });

  it("ignores pages and the player library", () => {
    const reading = readRequests([
      piece(0, 403, { kind: "document" }),
      piece(0, 404, { kind: "library" }),
    ]);
    assert.equal(reading.media, 0);
    assert.equal(reading.refused, 0);
  });
});

describe("the clock", () => {
  it("reads steady play as a ratio of one", () => {
    const clock = readClock(playing(0, 101, 0), 0, 10_000);
    assert.equal(clock.wantedS, 10);
    assert.equal(clock.ratio, 1);
    assert.equal(clock.stoodS, 0);
    assert.equal(clock.frames, 300);
  });

  it("finds the time the playhead stood although play was wanted", () => {
    const samples = [
      ...playing(0, 30, 0),
      ...playing(3_000, 20, 2.9).map((sample) => ({ ...sample, ct: 2.9 })),
      ...playing(5_000, 30, 3),
    ];
    const clock = readClock(samples, 0, 10_000);
    assert.equal(clock.longestStandS, 2);
    assert.equal(clock.stoodS, 2);
    assert.ok((clock.ratio ?? 1) < 0.8);
  });

  it("does not count a pause as standing", () => {
    const samples = [
      ...playing(0, 30, 0),
      ...playing(3_000, 20, 2.9, { paused: true }).map((sample) => ({
        ...sample,
        ct: 2.9,
      })),
      ...playing(5_000, 30, 2.9),
    ];
    const clock = readClock(samples, 0, 10_000);
    assert.equal(clock.stoodS, 0);
    assert.equal(clock.ratio, 1);
  });

  it("finds when the playhead first moves", () => {
    const samples = [
      ...playing(0, 20, 0, { paused: true }).map((sample) => ({
        ...sample,
        ct: 0,
      })),
      ...playing(2_000, 10, 0).map((sample) => ({ ...sample, ct: 0 })),
      ...playing(3_000, 10, 0.1),
    ];
    assert.equal(clockMovesAt(samples, 2_000), 3_000);
    assert.equal(clockMovesAt(samples.slice(0, 30), 2_000), null);
  });
});

describe("the clock over a watch period", () => {
  // Each of these read as a ratio of 1 with no stand: the clock was only
  // measured while the player still looked healthy.
  it("counts the time after the player went away", () => {
    const samples = [
      ...playing(0, 50, 0),
      ...playing(5_000, 350, 0, { root: false, video: false }),
    ];
    assert.ok((readClock(samples, 0, 40_000).wallRatio ?? 1) < 0.2);
  });

  it("counts the time after the player paused by itself", () => {
    const samples = [
      ...playing(0, 50, 0),
      ...playing(5_000, 350, 4.9, { paused: true }).map((sample) => ({
        ...sample,
        ct: 4.9,
      })),
    ];
    assert.ok((readClock(samples, 0, 40_000).wallRatio ?? 1) < 0.2);
  });

  it("counts a long time without readings in which the playhead stood", () => {
    const samples = [...playing(0, 50, 0), ...playing(35_000, 50, 5)];
    const clock = readClock(samples, 0, 40_000);
    assert.ok((clock.wallRatio ?? 1) < 0.3);
    assert.ok(clock.longestStandS >= 30);
  });

  it("does not blame the player for a time without readings in which it played on", () => {
    const samples = [...playing(0, 50, 0), ...playing(35_000, 50, 35)];
    const clock = readClock(samples, 0, 40_000);
    assert.ok((clock.wallRatio ?? 0) > 0.95);
    assert.equal(clock.longestStandS, 0);
  });

  it("does not take a busy page for a frozen picture", () => {
    // The page took no reading for 4.9 s while the video played on; the
    // first reading after it came before the first frame was counted.
    const after = playing(14_900, 280, 14.9).map((sample, index) => ({
      ...sample,
      frames: 297 + index * 3,
    }));
    const samples = [...playing(0, 100, 0), ...after];
    assert.ok(readClock(samples, 0, 42_000).longestNoFrameS <= 0.5);
  });

  it("does not add up two freezes with a frame drawn in the pause between", () => {
    const frozen = (fromW: number, fromCt: number, count: number, n: number) =>
      playing(fromW, count, fromCt, { frames: n });
    const samples = [
      ...frozen(0, 0, 13, 5),
      ...playing(1_300, 5, 1.2, { paused: true, ct: 1.2, frames: 6 }),
      ...frozen(1_800, 1.3, 14, 6),
    ];
    const { longestNoFrameS } = readClock(samples, 0, Infinity);
    assert.ok(longestNoFrameS < 1.5, String(longestNoFrameS));
  });

  it("finds a picture that froze while the clock ran on", () => {
    const frozen = playing(5_000, 350, 5).map((sample) => ({
      ...sample,
      frames: 150,
    }));
    const clock = readClock([...playing(0, 50, 0), ...frozen], 0, 40_000);
    assert.ok(clock.longestNoFrameS >= 34, String(clock.longestNoFrameS));
    assert.equal(readClock(playing(0, 400, 0), 0, 40_000).longestNoFrameS, 0);
  });
});

describe("the numbers every case reports", () => {
  const segment = (w: number, status: number): RecordedRequest => ({
    w,
    kind: "segment",
    host: "h",
    path: "d/seg-1.m4s",
    method: "GET",
    hasToken: true,
    status,
  });
  const loads = (...names: string[]): PageEvent[] => [
    { w: 0, doc: 1, kind: "doc", name: "lesson A" },
    ...names.map((name, index) => mark(index + 1, name, { id: "lesson-1" })),
  ];

  it("are not measured, instead of zero, when the run saw nothing to count", () => {
    // No mark of the player and no lesson file at all: a renamed mark or a
    // deaf collector must not read as "no reload, no refusal".
    const blind = commonMetrics({
      ...emptyRecording(),
      samples: playing(0, 50, 0),
    });
    assert.equal(blind.pageReloads, null);
    assert.equal(blind.lessonReloads, null);
    assert.equal(blind.qualityStepsDown, null);
    assert.equal(blind.refusedUnhealed, null);
    const seen = commonMetrics({
      ...emptyRecording(),
      events: loads("shaka-load"),
      requests: [segment(1, 200)],
    });
    assert.equal(seen.pageReloads, 0);
    assert.equal(seen.lessonReloads, 0);
    assert.equal(seen.qualityStepsDown, 0);
    assert.equal(seen.refusedUnhealed, 0);
  });

  it("do not count the player's own retry of a failed load as a reload", () => {
    assert.equal(
      countLessonReloads(loads("shaka-load", "load-retry", "shaka-load")),
      0,
    );
    assert.equal(countLessonReloads(loads("shaka-load", "shaka-load")), 1);
    assert.equal(
      countLessonReloads(
        loads("shaka-load", "load-retry", "shaka-load", "shaka-load"),
      ),
      1,
    );
  });

  it("count a reload before a retry that was given up for another lesson", () => {
    const load = (w: number, id: string) => mark(w, "shaka-load", { id });
    const given = [
      load(1, "a"),
      load(2, "a"),
      mark(3, "load-retry"),
      load(4, "b"),
    ];
    assert.equal(countLessonReloads(given), 1);
    // Given up by the second lesson, for the first one again.
    assert.equal(
      countLessonReloads([
        load(1, "a"),
        load(2, "b"),
        mark(3, "load-retry"),
        load(4, "a"),
      ]),
      1,
    );
    // Nor does the retry excuse the first lesson's later return.
    assert.equal(
      countLessonReloads([
        load(1, "a"),
        mark(2, "load-retry"),
        load(3, "b"),
        load(4, "a"),
      ]),
      1,
    );
  });

  it("include the lesson files a server failed on", () => {
    const metrics = commonMetrics({
      ...emptyRecording(),
      requests: [segment(1, 503), segment(2, 200)],
    });
    assert.equal(metrics.serverErrors, 1);
  });

  it("include the longest time of a frozen picture", () => {
    const frozen = playing(5_000, 350, 5).map((sample) => ({
      ...sample,
      frames: 150,
    }));
    const metrics = commonMetrics({
      ...emptyRecording(),
      samples: [...playing(0, 50, 0), ...frozen],
    });
    assert.ok((metrics.frozenPictureS ?? 0) >= 34);
  });
});

describe("a lesson opened by a click", () => {
  const next = "/learn/course/lecture-3";

  it("is there when the picture returns after the old one went away", () => {
    const samples = [
      ...playing(0, 20, 300),
      ...playing(2_000, 8, 0, { path: next, rs: 0, h: 0, loader: true }),
      ...playing(2_800, 20, 0, { path: next }),
    ];
    assert.equal(
      pictureAfterChange({ samples, events: [] }, 1_950, next),
      2_800,
    );
  });

  it("is there at once when a prepared video element is swapped in", () => {
    const samples = [
      ...playing(0, 20, 300),
      ...playing(2_000, 20, 0, { path: next, id: 2 }),
    ];
    assert.equal(
      pictureAfterChange({ samples, events: [] }, 1_950, next),
      2_000,
    );
  });

  it("is there when the same element plays another file", () => {
    const samples = [
      ...playing(0, 5, 40, { file: 1 }),
      ...playing(500, 5, 0, { file: 2, path: "/learn/course/lecture-2" }),
    ];
    assert.equal(
      pictureAfterChange(
        { samples, events: [] },
        450,
        "/learn/course/lecture-2",
      ),
      500,
    );
  });

  it("falls back on the first frame the page reported", () => {
    const samples = [
      ...playing(0, 20, 300),
      ...playing(2_000, 20, 0, { path: next }),
    ];
    const events: PageEvent[] = [
      { w: 2_040, doc: 1, kind: "first-frame", name: "", standby: false },
    ];
    assert.equal(pictureAfterChange({ samples, events }, 1_950, next), 2_040);
    assert.equal(
      pictureAfterChange({ samples, events: [] }, 1_950, next),
      null,
    );
  });
});

describe("the chosen track", () => {
  it("finds when it is back on a height", () => {
    const track = (height: number) => ({
      track: {
        height,
        top: 1080,
        codec: "av01",
        auto: true,
        estimate: 5e6,
        manifest: "DASH",
      },
    });
    const samples = [
      ...playing(0, 10, 0, track(360)),
      ...playing(1_000, 10, 1, track(1080)),
    ];
    assert.equal(trackReachesAt(samples, 0, 1080), 1_000);
    assert.equal(trackReachesAt(samples.slice(0, 10), 0, 1080), null);
  });
});

describe("whether a case reached the state it tests", () => {
  const track = (more: Partial<TrackReading> = {}): TrackReading => ({
    height: 1080,
    top: 1080,
    codec: "avc1",
    auto: true,
    estimate: 9e6,
    manifest: "DASH",
    ...more,
  });
  const media = (w: number, name: string, standby = false): PageEvent => ({
    w,
    doc: 1,
    kind: "media",
    name,
    standby,
  });

  it("lesson change: the player loaded another lesson after the click", () => {
    const a = mark(100, "shaka-load", { id: "lesson-1" });
    const b = mark(8_200, "shaka-load", { id: "lesson-3" });
    assert.equal(ready.lessonChange([a, b], 8_000), true);
    // The address changed and lesson A's own video played on.
    assert.equal(ready.lessonChange([a], 8_000), false);
    assert.equal(
      ready.lessonChange(
        [a, mark(8_200, "shaka-load", { id: "lesson-1" })],
        8_000,
      ),
      false,
    );
  });

  it("hover, then click: the hover also started a preparation", () => {
    const a = mark(100, "shaka-load", { id: "lesson-1" });
    const b = mark(8_200, "shaka-load", { id: "lesson-3" });
    const prepare = mark(7_800, "standby-prepare");
    assert.equal(ready.lessonChange([a, prepare, b], 8_000, 7_600), true);
    // Without one the case is a plain click, which case 2 already is.
    assert.equal(ready.lessonChange([a, b], 8_000, 7_600), false);
    // The prepared lesson may have been loaded during the hover.
    const early = mark(7_900, "shaka-load", { id: "lesson-3" });
    assert.equal(ready.lessonChange([a, prepare, early], 8_000, 7_600), true);
  });

  it("line cut: the playhead stands where the test put it, on an empty buffer", () => {
    const standing = playing(0, 30, 120, { ahead: 0, rs: 1 }).map((sample) => ({
      ...sample,
      ct: 120,
    }));
    assert.equal(ready.lineCut(standing, 120), true);
    // The player is gone: nothing is paused and nothing is buffered either.
    const gone = playing(0, 30, 0, { root: false, video: false });
    assert.equal(ready.lineCut(gone, 120), false);
    assert.equal(ready.lineCut(standing, 300), false);
    assert.equal(ready.lineCut(playing(0, 30, 118, { ahead: 0 }), 120), false);
    assert.equal(
      ready.lineCut(
        standing.map((sample) => ({ ...sample, paused: true })),
        120,
      ),
      false,
    );
  });

  it("HLS pick: an HLS lesson, and the player went to 360p by hand", () => {
    const hls = track({ manifest: "HLS" });
    const low = track({ manifest: "HLS", height: 360, auto: false });
    assert.equal(ready.hlsPick(hls, true, [hls, low]), true);
    // The label was found and clicked, and nothing changed.
    assert.equal(ready.hlsPick(hls, true, [hls, hls]), false);
    assert.equal(ready.hlsPick(track(), true, [low]), false);
    assert.equal(ready.hlsPick(hls, false, [low]), false);
  });

  it("pause cycles: full quality of 1080 before, and three pauses and plays happened", () => {
    const cycles = [100, 200, 300].flatMap((w) => [
      media(w, "pause"),
      media(w + 50, "play"),
    ]);
    assert.equal(ready.pauseCycles(track(), cycles, 100), true);
    // The key did nothing.
    assert.equal(ready.pauseCycles(track(), [], 100), false);
    assert.equal(ready.pauseCycles(track(), cycles.slice(0, 4), 100), false);
    // Events of the hidden spare video do not count.
    assert.equal(
      ready.pauseCycles(
        track(),
        cycles.map((event) => ({ ...event, standby: true })),
        100,
      ),
      false,
    );
    // A player held to 720p looks "full" when only its own top is asked.
    assert.equal(
      ready.pauseCycles(track({ height: 720, top: 720 }), cycles, 100),
      false,
    );
    assert.equal(ready.pauseCycles(null, cycles, 100), false);
  });

  it("pick, then Auto: full quality before, 360p by hand, then Auto on again", () => {
    const low = track({ height: 360, auto: false });
    const autoOn = [track({ height: 360 })];
    assert.equal(ready.pickThenAuto(track(), low, autoOn), true);
    // The lesson was on 360p before anything was picked.
    assert.equal(
      ready.pickThenAuto(track({ height: 360 }), low, autoOn),
      false,
    );
    assert.equal(
      ready.pickThenAuto(track(), track({ height: 360 }), autoOn),
      false,
    );
    assert.equal(ready.pickThenAuto(track(), low, [low]), false);
    assert.equal(ready.pickThenAuto(null, low, autoOn), false);
  });
});

describe("the height lost in pauses", () => {
  const track = (height: number): TrackReading => ({
    height,
    top: 1080,
    codec: "avc1",
    auto: true,
    estimate: 0,
    manifest: "DASH",
  });
  it("is the lowest since the pauses began", () => {
    const samples = [
      ...playing(0, 1, 0, { track: track(720) }),
      ...playing(1_000, 1, 1, { track: track(1080) }),
    ];
    assert.equal(heightLost(track(1080), samples, 0, 900), 360);
    assert.equal(heightLost(track(1080), samples, 500, 900), 0);
  });
  it("is not measured when the player says nothing after the last resume", () => {
    const samples = [
      ...playing(0, 1, 0, { track: track(1080) }),
      ...playing(1_000, 30, 1),
    ];
    assert.equal(heightLost(track(1080), samples, 0, 900), null);
  });
});

describe("the codec of the older-laptop case", () => {
  it("counts the readings in which the player played anything but H.264", () => {
    const track = (codec: string) => ({
      track: {
        height: 1080,
        top: 1080,
        codec,
        auto: true,
        estimate: 9e6,
        manifest: "DASH",
      },
    });
    const samples = [
      ...playing(0, 3, 0, track("av01")),
      ...playing(300, 5, 0.3, track("avc1")),
    ];
    assert.equal(countTracksNot(samples, "avc1"), 3);
    assert.equal(countTracksNot(samples.slice(3), "avc1"), 0);
    // No reading of the track at all is not "all H.264".
    assert.equal(countTracksNot(playing(0, 5, 0), "avc1"), null);
  });
});

describe("which lesson is on screen", () => {
  const B = "/learn/course/lecture-3";
  const file = (asset: number) => ({
    track: {
      height: 1080,
      top: 1080,
      codec: "avc1",
      auto: true,
      estimate: 9e6,
      manifest: "DASH",
      asset,
    },
  });
  /** Lesson A plays for 8 s, with its file read once a second. */
  const lessonA = () =>
    playing(0, 80, 100).map((sample, index) =>
      index % 10 === 0 ? { ...sample, ...file(111) } : sample,
    );

  it("counts the time the old lesson's file shows under the new lesson's address", () => {
    // Its still stays for 9 s, then lesson B's own video comes.
    const held = playing(8_000, 90, 108, { path: B, paused: true }).map(
      (sample) => ({ ...sample, ct: 108 }),
    );
    const next = playing(17_000, 50, 0, { path: B, id: 2, ...file(222) });
    const samples = [...lessonA(), ...held, ...next];
    assert.ok((oldLessonPictureS(samples, 8_000, B) ?? 0) >= 8.5);
    assert.equal(ready.otherLessonPlays(samples, 8_000, B), true);
    // The old lesson's video playing on for good is not "lesson B plays".
    const forGood = [...lessonA(), ...playing(8_000, 250, 108, { path: B })];
    assert.equal(ready.otherLessonPlays(forGood, 8_000, B), false);
    assert.ok((oldLessonPictureS(forGood, 8_000, B) ?? 0) >= 24);
  });

  it("counts nothing when the new lesson's own video comes at once", () => {
    const next = playing(8_000, 50, 0, { path: B, id: 2, ...file(222) });
    assert.equal(oldLessonPictureS([...lessonA(), ...next], 8_000, B), 0);
  });

  it("is not measured when the player never said which file it plays", () => {
    const samples = [
      ...playing(0, 80, 100),
      ...playing(8_000, 50, 0, { path: B }),
    ];
    assert.equal(oldLessonPictureS(samples, 8_000, B), null);
    assert.equal(ready.otherLessonPlays(samples, 8_000, B), false);
  });

  it("does not take another lesson than the one clicked for it", () => {
    const a = mark(100, "shaka-load", { id: "course-lesson-1" });
    const c = mark(8_200, "shaka-load", { id: "course-lesson-4" });
    const b = mark(8_200, "shaka-load", { id: "course-lesson-3" });
    assert.equal(ready.lessonChange([a, c], 8_000, undefined, 3), false);
    assert.equal(ready.lessonChange([a, b], 8_000, undefined, 3), true);
    // Ids without a number at their end cannot be told apart this way.
    const other = mark(8_200, "shaka-load", { id: "8c1e-4f" });
    assert.equal(ready.lessonChange([a, other], 8_000, undefined, 3), true);
  });

  it("takes only the player's own preparation mark as proof of a hover", () => {
    const a = mark(100, "shaka-load", { id: "lesson-1" });
    const b = mark(8_200, "shaka-load", { id: "lesson-3" });
    // This mark is also written on a plain click.
    const click = mark(8_050, "shaka-preload-started");
    assert.equal(ready.lessonChange([a, click, b], 8_000, 7_600), false);
  });

  it("finds where a lesson starts", () => {
    assert.equal(startsAtS(playing(0, 50, 0), 0), 0);
    assert.equal(startsAtS(playing(0, 50, 300), 0), 300);
    const waiting = playing(0, 20, 0, { rs: 0, h: 0 });
    assert.equal(startsAtS([...waiting, ...playing(2_000, 20, 140)], 0), 140);
    assert.equal(startsAtS(waiting, 0), null);
  });
});

describe("a reload of the same lesson", () => {
  const loads = (reloadW: number): PageEvent[] => [
    mark(1, "shaka-load", { id: "lesson-1" }),
    mark(reloadW, "shaka-load", { id: "lesson-1" }),
  ];
  const gone = (fromW: number, count: number, ct: number) =>
    playing(fromW, count, ct, { rs: 0, h: 0, loader: true }).map((sample) => ({
      ...sample,
      ct,
    }));

  it("finds the place before and after, and the time without a picture", () => {
    const samples = [
      ...playing(0, 200, 0),
      ...gone(20_000, 30, 20),
      ...playing(23_000, 100, 20.4),
    ];
    const reload = readReload(samples, loads(20_050));
    assert.equal(reload?.count, 1);
    assert.ok(Math.abs((reload?.placeOffS ?? 9) - 0.5) < 0.2);
    assert.equal(reload?.noPictureS, 3);
    assert.equal(reload?.movingAt, 23_000);
  });

  it("does not take the start's own second load for the reload", () => {
    const samples = [
      ...playing(0, 200, 0),
      ...gone(20_000, 30, 20),
      ...playing(23_000, 100, 20.4),
    ];
    const events = [
      mark(1, "shaka-load", { id: "lesson-1" }),
      ...loads(20_050),
    ];
    assert.equal(readReload(samples, events, 15_000)?.reloadW, 20_050);
    assert.equal(readReload(samples, loads(20_050), 21_000), null);
  });

  it("does not count a reload at the same place as a jump of the playhead", () => {
    // The element is emptied (playhead 0, no data) and filled again.
    const empty = playing(20_000, 30, 0, { rs: 0, h: 0, loader: true }).map(
      (sample) => ({ ...sample, ct: 0 }),
    );
    const same = [
      ...playing(0, 200, 0),
      ...empty,
      ...playing(23_000, 100, 20.4),
    ];
    assert.equal(findJumps(same, []).length, 0);
    const elsewhere = [
      ...playing(0, 200, 0),
      ...empty,
      ...playing(23_000, 100, 50),
    ];
    assert.ok(findJumps(elsewhere, []).length > 0);
  });

  it("shows a reload that takes the lesson up in the wrong place", () => {
    const samples = [
      ...playing(0, 200, 0),
      ...gone(20_000, 30, 20),
      ...playing(23_000, 100, 40),
    ];
    assert.ok((readReload(samples, loads(20_050))?.placeOffS ?? 0) > 19);
  });

  it("tells the reload back up in quality from the one that repaired the damage", () => {
    const samples = [
      ...playing(0, 200, 0),
      ...gone(20_000, 30, 20),
      ...playing(23_000, 50, 20.4),
      ...gone(28_000, 10, 25.4),
      ...playing(29_000, 100, 25.6),
    ];
    const backUp = (w: number) =>
      mark(w, "decode-recovery", { step: "back-up", toHeight: 1080 });
    const both = [
      ...loads(20_050),
      mark(28_050, "shaka-load", { id: "lesson-1" }),
    ];
    const reading = readBackUpReload(samples, [...both, backUp(28_051)]);
    assert.equal(reading?.reloadW, 28_050);
    assert.equal(reading?.count, 2);
    assert.equal(reading?.movingAt, 29_000);
    assert.ok((reading?.placeOffS ?? 9) < 0.5);
    // A second load nobody explained, and a step up without a load.
    assert.equal(readBackUpReload(samples, both), null);
    assert.equal(
      readBackUpReload(samples, [...loads(20_050), backUp(26_000)]),
      null,
    );
  });

  it("is null when there was no reload, and reports when play never came back", () => {
    assert.equal(
      readReload(playing(0, 200, 0), [loads(5)[0] as PageEvent]),
      null,
    );
    const dead = [...playing(0, 200, 0), ...gone(20_000, 100, 20)];
    const reload = readReload(dead, loads(20_050));
    assert.equal(reload?.movingAt, null);
    assert.equal(reload?.placeOffS, null);
  });

  it("reads the sound: there, not muted, and with the picture", () => {
    const sound = (fromW: number, bytes: number, behind = 0, more = {}) =>
      playing(fromW, 50, 20).map((sample, index) => ({
        ...sample,
        muted: false,
        volume: 1,
        audioBytes: bytes + index * 1_200,
        frameT: (sample.ct ?? 0) - behind,
        ...more,
      }));
    const good = readSound(sound(0, 5_000), 0);
    assert.ok(good.bytes > 50_000);
    assert.equal(good.silentReadings, 0);
    assert.ok(good.pictureBehindS < 0.1);
    assert.equal(
      readSound(sound(0, 5_000, 0, { muted: true }), 0).silentReadings,
      50,
    );
    assert.equal(
      readSound(sound(0, 5_000, 0, { volume: 0 }), 0).silentReadings,
      50,
    );
    assert.ok(readSound(sound(0, 5_000, 2), 0).pictureBehindS >= 2);
    // No sound decoded at all.
    const none = playing(0, 50, 20).map((sample) => ({
      ...sample,
      audioBytes: 700,
    }));
    assert.equal(readSound(none, 0).bytes, 0);
  });
});

describe("what the screenshots showed", () => {
  const look = (w: number, green: number, blue: number, dark = 0) => ({
    w,
    green,
    blue,
    dark,
  });

  it("adds up the time each picture was on screen", () => {
    const looks = [
      ...Array.from({ length: 10 }, (_, i) => look(i * 300, 0.9, 0)),
      ...Array.from({ length: 5 }, (_, i) => look(3_000 + i * 300, 0, 0, 0.95)),
      ...Array.from({ length: 10 }, (_, i) => look(4_500 + i * 300, 0, 0.9)),
    ];
    const all = readLooks(looks, 0, 10_000);
    assert.equal(all.greenS, 3);
    assert.equal(all.darkS, 1.5);
    assert.ok(all.blueS >= 2.7);
    assert.equal(readLooks(looks, 4_500, 10_000).greenS, 0);
    assert.equal(readLooks([], 0, 10_000).count, 0);
  });
});

describe("frames per second of play", () => {
  // Ten seconds of play; the browser's own counts on each reading.
  const played = (
    callbacksPerS: number,
    decodedPerS: number,
    droppedPerS = 0,
  ) =>
    readClock(
      playing(0, 101, 0).map((sample, index) => ({
        ...sample,
        frames: Math.round((index * callbacksPerS) / 10),
        decoded: 100 + Math.round((index * decodedPerS) / 10),
        dropped: Math.round((index * droppedPerS) / 10),
      })),
      0,
      10_000,
    );

  it("counts what reached the screen, not the callbacks a busy page skipped", () => {
    // What a busy page gave for a video that showed all its 30 frames.
    assert.deepEqual(framesPerPlayedS(played(12, 30)), {
      callbacks: 12,
      shown: 30,
    });
  });

  it("finds a slide show by either count", () => {
    assert.equal(framesPerPlayedS(played(30, 30, 25)).shown, 5);
    assert.equal(framesPerPlayedS(played(2, 30)).callbacks, 2);
  });

  it("is not measured when nothing played or the browser gave no count", () => {
    const stood = readClock(
      playing(0, 50, 5).map((sample) => ({ ...sample, ct: 5 })),
      0,
      5_000,
    );
    assert.deepEqual(framesPerPlayedS(stood), { callbacks: null, shown: null });
    assert.equal(
      framesPerPlayedS(readClock(playing(0, 101, 0), 0, 10_000)).shown,
      null,
    );
  });
});

describe("the error message after the player gave up", () => {
  const gaveUp = (w: number) =>
    mark(w, "decode-recovery", { step: "error-screen", height: 720 });
  const withMessage = (fromW: number) => [
    ...playing(0, fromW / 100, 0),
    ...playing(fromW, 50, 61, { error: true, paused: true }),
  ];

  it("measures from the player's mark to the message on screen", () => {
    assert.equal(
      errorMessageAfterMarkS(withMessage(20_300), [gaveUp(20_000)], 0),
      0.3,
    );
    // A message held back behind a still picture for 25 s.
    assert.equal(
      errorMessageAfterMarkS(withMessage(45_000), [gaveUp(20_000)], 0),
      25,
    );
    // Already up as the mark is written.
    assert.equal(
      errorMessageAfterMarkS(withMessage(19_000), [gaveUp(20_000)], 0),
      0,
    );
  });

  it("is not measured without the mark, without the message, or by another step's mark", () => {
    assert.equal(errorMessageAfterMarkS(withMessage(20_300), [], 0), null);
    assert.equal(
      errorMessageAfterMarkS(playing(0, 300, 0), [gaveUp(20_000)], 0),
      null,
    );
    const stepDown = mark(20_000, "decode-recovery", { step: "step-down" });
    assert.equal(
      errorMessageAfterMarkS(withMessage(20_300), [stepDown], 0),
      null,
    );
    // Nothing from before the damage.
    assert.equal(
      errorMessageAfterMarkS(withMessage(20_300), [gaveUp(20_000)], 21_000),
      null,
    );
  });
});

describe("the lesson time read from the screenshots", () => {
  // Play from 61 s on at wall time 10 s; a screenshot every 300 ms, each
  // taking the 100 ms after its time. The pattern shows the lesson time within eight seconds.
  const samples = playing(10_000, 100, 61);
  const shots = (t: (w: number) => number | undefined) =>
    Array.from({ length: 30 }, (_, i) => {
      const w = 10_200 + i * 300;
      return { w, ms: 100, green: 0.95, blue: 0, dark: 0, t: t(w) };
    });
  const lessonTime = (w: number) => (61 + (w + 50 - 10_000) / 1000) % 8;

  it("finds the running video with the playhead", () => {
    const reading = readPictureTime(shots(lessonTime), samples, 10_000, 20_000);
    assert.equal(reading.read, 30);
    assert.equal(reading.unread, 0);
    assert.equal(reading.offS, 0);
    // The reader is a quarter of a second off at worst.
    const rough = shots((w) => (lessonTime(w) + 0.25) % 8);
    assert.ok((readPictureTime(rough, samples, 0, 20_000).offS ?? 9) <= 0.3);
  });

  it("finds a still picture that stays for good over the running video", () => {
    const still = readPictureTime(
      shots(() => 5),
      samples,
      10_000,
      20_000,
    );
    assert.ok((still.offS ?? 0) > 3);
  });

  it("finds a picture that comes late, and a black layer", () => {
    const late = shots((w) => (w < 12_000 ? 5 : lessonTime(w)));
    assert.ok((readPictureTime(late, samples, 10_000, 20_000).offS ?? 0) > 1);
    const black = shots(() => undefined).map((look) => ({
      ...look,
      green: 0,
      dark: 1,
    }));
    const reading = readPictureTime(black, samples, 10_000, 20_000);
    assert.equal(reading.unread, 30);
    assert.equal(reading.offS, null);
  });

  it("holds a still picture during the reload to the place before it", () => {
    assert.equal(
      readPictureTime(
        shots(() => 5),
        [],
        0,
        20_000,
        61,
      ).offS,
      0,
    );
    // A still of another place of the lesson, 2.5 s on.
    assert.equal(
      readPictureTime(
        shots(() => 7.5),
        [],
        0,
        20_000,
        61,
      ).offS,
      2.5,
    );
    // Across the pattern's turn: 63.5 s shows as 7.5, 64.5 s as 0.5.
    assert.equal(
      readPictureTime(
        shots(() => 0.5),
        [],
        0,
        20_000,
        63.5,
      ).offS,
      1,
    );
    // Today's reload is black: nothing to compare, which is no fault.
    assert.equal(
      readPictureTime(
        shots(() => undefined),
        [],
        0,
        20_000,
        61,
      ).offS,
      null,
    );
  });

  it("holds the still picture of a reload to the picture before it, until the new first frame", () => {
    // After a seek to 61 s the screen still shows the picture from before
    // the seek (lesson time 4.2): that, not the playhead, is "before".
    const shot = (w: number, t?: number) => ({
      w,
      ms: 100,
      green: t === undefined ? 0 : 0.95,
      blue: 0,
      dark: t === undefined ? 1 : 0,
      t,
    });
    const before = [shot(9_300, 3.9), shot(9_600, 4.2)];
    const frame: PageEvent = {
      w: 11_000,
      doc: 1,
      kind: "first-frame",
      name: "",
    };
    const during = (t?: number) =>
      [10_100, 10_400, 10_700].map((w) => shot(w, t));
    // The first frame of the lesson loaded again is of 61 s (5 of 8).
    const after = [shot(11_050, 5), shot(11_350, 5.3)];
    const read = (stills: ReturnType<typeof during>) =>
      readStillPicture(
        [...before, ...stills, ...after],
        [frame],
        10_000,
        12_000,
      );
    assert.deepEqual(read(during(4.2)), {
      read: 3,
      unread: 0,
      offS: 0,
      beforeT: 4.2,
    });
    // A still of another place: the start of the lesson (3.8 the short
    // way round the pattern's eight seconds).
    assert.equal(read(during(0)).offS, 3.8);
    // Today's reload is black: nothing to hold, which is no fault.
    assert.equal(read(during()).offS, null);
    // Without a first frame the reload's time ends when play is back.
    assert.equal(
      readStillPicture(
        [...before, ...during(4.2), ...after],
        [],
        10_000,
        11_200,
      ).offS,
      0.8,
    );
    assert.equal(
      readStillPicture(during(4.2), [frame], 10_000, 12_000).beforeT,
      null,
    );
    // The new video's own picture, up a moment before its first frame is
    // told (61 s is 5 of 8), is right as well; one of another place is not.
    const early = (t: number) =>
      readStillPicture(
        [...before, shot(10_100), shot(10_759, t), ...after],
        [frame],
        10_000,
        12_000,
        61,
      ).offS;
    assert.equal(early(4.98), 0.02);
    assert.equal(early(0), 3);

    // The reload back up in quality, at 61.4 s (5.4 of 8), is held to the same.
    const second = (t: number) =>
      readStillsOfReloads(
        [
          ...before,
          ...during(4.2),
          ...after,
          shot(12_800, 5.3),
          shot(13_200, t),
          shot(13_800, 5.6),
        ],
        [frame, { ...frame, w: 13_600 }],
        [
          { reloadW: 10_000, movingAt: 11_100, backT: 61 },
          { reloadW: 13_000, movingAt: 13_700, backT: 61.4 },
        ],
      );
    assert.equal(second(5.3), 0);
    // The still of the first reload, shown once more.
    assert.equal(second(2.6), 2.7);
  });

  it("leaves out a screenshot begun before the period", () => {
    const reading = readPictureTime(
      shots(() => 5),
      samples,
      10_250,
      20_000,
    );
    assert.equal(reading.read, 29);
  });
});

describe("a message in the player's place", () => {
  it("takes the player's error message and the page's notice, nothing else", () => {
    const [plain] = playing(0, 1, 0);
    assert.equal(showsMessage(plain), false);
    assert.equal(showsMessage(undefined), false);
    assert.equal(showsMessage({ ...(plain as Sample), error: true }), true);
    assert.equal(
      showsMessage({ ...(plain as Sample), notice: "access" }),
      true,
    );
  });

  it("takes a message that stays, not one that flashes under the loader", () => {
    const up = { error: true };
    // What plain dev did: a message for half a second, then the loader.
    const flash = [
      ...playing(0, 20, 61),
      ...playing(2_000, 5, 61, up),
      ...playing(2_500, 50, 61, { loader: true }),
    ];
    assert.equal(lastingMessageAt(flash, 0), null);
    const stays = [...flash, ...playing(7_500, 50, 61, { notice: "access" })];
    assert.equal(lastingMessageAt(stays, 0), 7_500);
    assert.equal(lastingMessageAt(playing(0, 20, 61, up), 500), 500);
  });

  it("counts the screenshots of the old picture from a quarter second after it came up", () => {
    const looks = [9_900, 10_000, 10_200, 10_250, 10_500, 10_800].map((w) => ({
      w,
      green: 0.95,
      blue: 0,
      dark: 0,
    }));
    assert.equal(oldPictureLooksFrom(looks, 10_000), 3);
    assert.equal(oldPictureLooksFrom(looks, 11_000), 0);
    const dark = looks.map((look) => ({ ...look, green: 0, dark: 1 }));
    assert.equal(oldPictureLooksFrom(dark, 10_000), 0);
  });
});

describe("a lesson clicked while the first one loads again", () => {
  const B = "/learn/course/lecture-3";
  // Lesson A's reload ends just after the click: its picture comes back
  // for a second under the new address, then lesson B loads.
  const recording = () => {
    const a = playing(0, 100, 51).map((s) => ({ ...s, file: 111 }));
    const reloading = playing(10_000, 12, 61, { rs: 0, h: 0, file: 111 });
    const back = playing(11_200, 10, 61, { path: B, file: 111 });
    const loading = playing(12_200, 20, 0, { path: B, rs: 0, h: 0, file: 222 });
    const b = playing(14_200, 60, 0, { path: B, file: 222 });
    return [...a, ...reloading, ...back, ...loading, ...b];
  };
  const click = { w: 11_000, kind: "lesson-change" as const, detail: B };

  it("does not take the first lesson's returning picture for the second lesson's", () => {
    const samples = recording();
    assert.equal(findJumps(samples, [click]).length, 0);
    assert.equal(
      pictureAfterChange({ ...emptyRecording(), samples }, click.w, B),
      14_200,
    );
    // While the second lesson has no picture yet, the first frame of the
    // first lesson's reload is not it either.
    const early = samples.filter((sample) => sample.w < 13_000);
    const frame: PageEvent = {
      w: 11_150,
      doc: 1,
      kind: "first-frame",
      name: "",
      standby: false,
    };
    assert.equal(
      pictureAfterChange({ samples: early, events: [frame] }, click.w, B),
      null,
    );
    assert.ok((oldLessonPictureS(samples, click.w, B) ?? 0) >= 0.9);
  });

  it("counts every screenshot of the first lesson's picture once the page is the other lesson's", () => {
    // 11_200: the first reading of the other lesson's page. In this
    // recording the first lesson's picture stays a second longer.
    const pageW = pageChangedAt(recording(), click.w) ?? 0;
    const looks = [10_900, 11_100, 11_300, 11_500, 11_800, 12_100, 12_500].map(
      (w) => ({ w, green: w < 12_200 ? 0.95 : 0, blue: 0, dark: 0 }),
    );
    // 11_500, 11_800 and 12_100: no half second of grace, no "until the
    // video has gone", no three seconds.
    assert.equal(oldPictureLooksFrom(looks, pageW), 3);
    // Between the click and the page change it is reported, not counted.
    assert.equal(readLooks(looks, click.w, pageW).greenS, 0);
    assert.equal(oldPictureLooksFrom(looks.slice(0, 3), pageW), 0);
  });

  it("knows when too few screenshots were taken to say", () => {
    const every = (ms: number) =>
      Array.from({ length: 40 }, (_, i) => ({
        w: 10_000 + i * ms,
        green: 0,
        blue: 0,
        dark: 1,
      }));
    assert.equal(longestLookGapS(every(250), 11_200, 14_200), 0.25);
    assert.equal(longestLookGapS(every(1_500), 11_200, 14_200), 1.5);
    // None at all, or none after the first second.
    assert.equal(longestLookGapS([], 11_200, 14_200), 3);
    assert.equal(longestLookGapS(every(250).slice(0, 9), 11_200, 14_200), 2.2);
  });

  it("finds when the page became the other lesson's", () => {
    assert.equal(pageChangedAt(recording(), click.w), 11_200);
    assert.equal(pageChangedAt(playing(0, 300, 0), 5_000), null);
  });

  it("tells a reload that is still open at the page change from one that drew a frame", () => {
    // The first lesson waits for its pieces: no frame from the reload on.
    const waiting = [
      ...playing(0, 100, 51),
      ...playing(10_000, 12, 61, { rs: 0, h: 0, frames: 297 }),
      ...playing(11_200, 20, 0, { path: B, rs: 0, h: 0, frames: 297 }),
    ];
    assert.equal(frameDrawnBetween(waiting, [], 10_050, 11_200), false);
    // In recording() its picture came back and frames were drawn again.
    assert.equal(frameDrawnBetween(recording(), [], 10_050, 12_000), true);
    // A first frame alone is enough, but not one of the hidden spare video.
    const frame: PageEvent = {
      w: 10_900,
      doc: 1,
      kind: "first-frame",
      name: "",
    };
    assert.equal(frameDrawnBetween(waiting, [frame], 10_050, 11_200), true);
    assert.equal(
      frameDrawnBetween(waiting, [{ ...frame, standby: true }], 10_050, 11_200),
      false,
    );
    assert.equal(frameDrawnBetween(waiting, [frame], 10_950, 11_200), false);
  });
});
