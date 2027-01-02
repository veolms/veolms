/**
 * What a case does to the page, the way a learner does it: real clicks and
 * key presses. The page is never driven by running script in it, except
 * `seekTo`, which the result marks as the test's own seek.
 */
import type { Locator } from "@playwright/test";

import {
  oldLessonPictureS,
  startsAtS,
  clockMovesAt,
  readClock,
  ready,
  firstPictureAt,
  framesPerPlayedS,
  hasPicture,
  pictureAfterChange,
  secondsBetween,
} from "./analysis.ts";
import type { GateEnv } from "./env.ts";
import type { GateSession } from "./session.ts";
import type { Metrics } from "./types.ts";

const ROOT = "[data-video-player-root]";
const MAIN_VIDEO = `${ROOT} video:not([data-player-standby])`;
const MENU_ITEMS =
  "[role=menuitem],[role=menuitemradio],[role=option],[role=menu] button,[role=dialog] button";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Opens a lesson page. Returns the wall time the navigation began. */
export async function openLesson(
  session: GateSession,
  env: GateEnv,
  lessonPath: string,
): Promise<number> {
  const startedAt = Date.now();
  await session.page.goto(`${env.origin}${lessonPath}`, {
    waitUntil: "commit",
    timeout: 90_000,
  });
  return startedAt;
}

/** Waits for the first picture after `fromW`. Returns its wall time. */
export async function waitForPicture(
  session: GateSession,
  fromW: number,
  timeoutMs: number,
): Promise<number | null> {
  await session.until((recording) => {
    const latest = recording.samples.at(-1);
    return latest !== undefined && latest.w >= fromW && hasPicture(latest);
  }, timeoutMs);
  return firstPictureAt(session.recording.samples, fromW);
}

/** Presses the player's Play button. Returns the wall time of the press. */
export async function pressPlay(session: GateSession): Promise<number> {
  const button = session.page.locator(`${ROOT} button[aria-label^='Play']`);
  const pressedAt = session.act("play");
  if (await button.count()) {
    await button
      .first()
      .click({ timeout: 5_000 })
      .catch(() => session.page.keyboard.press("k"));
  } else {
    await session.page
      .locator(ROOT)
      .first()
      .click({
        position: { x: 300, y: 150 },
        timeout: 5_000,
      });
  }
  return pressedAt;
}

/** Waits until the playhead moves after `fromW`. Returns that wall time. */
export async function waitForMovingClock(
  session: GateSession,
  fromW: number,
  timeoutMs: number,
  path?: string,
): Promise<number | null> {
  await session.until(
    (recording) => clockMovesAt(recording.samples, fromW, path) !== null,
    timeoutMs,
  );
  return clockMovesAt(session.recording.samples, fromW, path);
}

/** The "k" key: pause when playing, play when paused. */
export async function pressPauseKey(
  session: GateSession,
  kind: "pause" | "play",
): Promise<number> {
  const pressedAt = session.act(kind, "key k");
  await session.page.keyboard.press("k");
  return pressedAt;
}

/** A lesson's row in the lesson list. */
export function lessonRow(session: GateSession, number: number): Locator {
  return session.page.locator(`[data-lesson-number='${number}']`).first();
}

/**
 * The lesson's row, brought into view. The list shows the rows of open
 * sections only, and opens just the section of the lesson that plays: the
 * row's section is opened first, by a click on its heading, as a learner
 * does.
 */
export async function showLessonRow(
  session: GateSession,
  number: number,
): Promise<Locator> {
  const row = lessonRow(session, number);
  if ((await row.count()) === 0) {
    const sections = session.page.locator("[data-lesson-range]");
    // "3-4": the lessons a section numbers.
    const ranges = await sections.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("data-lesson-range")),
    );
    const index = ranges.findIndex((range) => {
      const [first, last] = (range ?? "").split("-").map(Number);
      return (first ?? NaN) <= number && number <= (last ?? NaN);
    });
    if (index < 0) {
      throw new Error(`the lesson list has no section with lesson ${number}`);
    }
    session.act("note", `open the section of lesson ${number}`);
    await sections
      .nth(index)
      .locator("button[aria-expanded='false']")
      .first()
      .click({ timeout: 8_000 });
  }
  await row.scrollIntoViewIfNeeded({ timeout: 8_000 });
  return row;
}

/**
 * Picks a quality in the player's settings menu by the start of its label
 * ("360p", "Auto"). Returns the labels the menu showed, for the result, and
 * the wall time of the click on the quality (null: it was not in the menu).
 */
export async function pickQuality(
  session: GateSession,
  label: string,
): Promise<{ picked: boolean; menu: string[]; pickedAt: number | null }> {
  const { page } = session;
  const root = page.locator(ROOT).first();
  const box = await root.boundingBox();
  // Moving the pointer over the player brings its controls up.
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 20);
  }
  await sleep(300);
  await page
    .locator(
      `${ROOT} button[aria-label*='etting' i], ${ROOT} button[aria-label*='quality' i]`,
    )
    .first()
    .click({ timeout: 4_000 });
  await sleep(500);
  const qualityEntry = page
    .locator(MENU_ITEMS)
    .filter({ hasText: /quality/iu })
    .first();
  if (await qualityEntry.count()) {
    await qualityEntry.click({ timeout: 4_000 });
    await sleep(500);
  }
  const menu = (await page.locator(MENU_ITEMS).allInnerTexts())
    .map((text) => text.replace(/\s+/gu, " ").trim())
    .slice(0, 12);
  const target = page
    .locator(MENU_ITEMS)
    .filter({ hasText: new RegExp(`^\\s*${label}`, "iu") })
    .first();
  const found = (await target.count()) > 0;
  let pickedAt: number | null = null;
  if (found) {
    pickedAt = session.act("quality", label);
    await target.click({ timeout: 4_000 });
  }
  await sleep(400);
  await page.keyboard.press("Escape").catch(() => {});
  return { picked: found, menu, pickedAt };
}

/** Moves the playhead from outside the page (recorded as the test's seek). */
export async function seekTo(
  session: GateSession,
  seconds: number,
): Promise<void> {
  session.act("seek", String(seconds));
  await session.page.evaluate(
    ([selector, time]) => {
      const video = document.querySelector<HTMLVideoElement>(
        selector as string,
      );
      if (video) video.currentTime = time as number;
    },
    [MAIN_VIDEO, seconds] as const,
  );
}

export interface LessonStart {
  openedAt: number;
  pictureAt: number;
  pressedAt: number;
  movingAt: number;
}

/**
 * The start every case shares: open the lesson, wait for its picture, press
 * Play, wait for the playhead to move. Writes `pictureS` and `playS` into
 * the case's numbers as it goes, and stops the case when the lesson does
 * not start: nothing after that would mean anything.
 */
export async function startLesson(
  run: { env: GateEnv; session: GateSession; metrics: Metrics },
  lessonPath: string,
  limits: { pictureMs?: number; playMs?: number } = {},
): Promise<LessonStart> {
  const { session, env, metrics } = run;
  const pictureMs = limits.pictureMs ?? 70_000;
  const playMs = limits.playMs ?? 20_000;
  metrics.pictureS = null;
  metrics.playS = null;
  const openedAt = await openLesson(session, env, lessonPath);
  const pictureAt = await waitForPicture(session, openedAt, pictureMs);
  if (pictureAt === null) {
    throw new Error(
      `no picture within ${pictureMs / 1000} s of opening the lesson`,
    );
  }
  metrics.pictureS = secondsBetween(openedAt, pictureAt);
  metrics.startsAtS = startsAtS(session.recording.samples, openedAt);
  // The page has to be ready to take the click: a learner needs a moment too.
  await sleep(1_500);
  const pressedAt = await pressPlay(session);
  const movingAt = await waitForMovingClock(session, pressedAt, playMs);
  if (movingAt === null) {
    throw new Error(
      `the playhead did not move within ${playMs / 1000} s of pressing Play`,
    );
  }
  metrics.playS = secondsBetween(pressedAt, movingAt);
  return { openedAt, pictureAt, pressedAt, movingAt };
}

export interface LessonChange {
  clickedAt: number;
  pictureAt: number;
  movingAt: number;
  /** The lesson clicked, by its name in the recording. */
  target: string;
}

/**
 * Opens another lesson of the same course by a click on its row in the
 * lesson list, after resting the pointer on the row for `hoverMs` when that
 * is given. Writes `changePictureS` and `changePlayS`. Whether the first
 * lesson's picture comes back is known only at the case's end: `playedOn`.
 */
export async function changeLesson(
  run: { session: GateSession; metrics: Metrics },
  targetPath: string,
  options: { hoverMs?: number } = {},
): Promise<LessonChange> {
  const { session, metrics } = run;
  metrics.changePictureS = null;
  metrics.changePlayS = null;
  metrics.oldLessonPictureS = null;
  metrics.caseReady = null;
  const hoverAt = options.hoverMs === undefined ? undefined : Date.now();
  const number = Number(/(\d+)\/?$/u.exec(targetPath)?.[1]);
  const row = await showLessonRow(session, number);
  if (options.hoverMs !== undefined) {
    await row.hover({ timeout: 8_000 });
    await sleep(options.hoverMs);
  }
  const clickedAt = session.act("lesson-change", targetPath);
  await row.click({ timeout: 8_000 });

  // The recording knows a lesson by its name, not by its path.
  const target = session.scrub(targetPath);
  const picture = () =>
    pictureAfterChange(session.recording, clickedAt, target);
  await session.until(() => picture() !== null, 40_000);
  const pictureAt = picture();
  if (pictureAt === null) {
    throw new Error("no picture of the next lesson within 40 s of the click");
  }
  metrics.changePictureS = secondsBetween(clickedAt, pictureAt);
  const movingAt = await waitForMovingClock(session, pictureAt, 30_000, target);
  if (movingAt === null) {
    throw new Error(
      "the next lesson's playhead did not move within 30 s of its picture",
    );
  }
  metrics.changePlayS = secondsBetween(clickedAt, movingAt);
  const { samples, events } = session.recording;
  metrics.caseReady =
    ready.lessonChange(events, clickedAt, hoverAt, number) &&
    ready.otherLessonPlays(samples, clickedAt, target)
      ? 1
      : 0;
  // The later of the two lessons' starts: both start at their start.
  const startsAt = startsAtS(samples, clickedAt, target);
  metrics.startsAtS =
    startsAt === null ? null : Math.max(startsAt, metrics.startsAtS ?? 0);
  return { clickedAt, pictureAt, movingAt, target };
}

/**
 * The numbers of a case's last watch period, from `fromW` to now: did the
 * video play on? Every case ends with this, whatever it did before. After a
 * lesson change (`change`) also: how long the first lesson's picture showed.
 */
export async function playedOn(
  run: {
    session: GateSession;
    metrics: Metrics;
    facts: Record<string, unknown>;
  },
  fromW: number,
  change?: LessonChange,
): Promise<void> {
  const toW = Date.now();
  // Readings arrive in batches, later on a busy computer: wait for the one
  // that closes the period, so that a late batch is not read as standing.
  const closed = await run.session.until(
    (recording) => (recording.samples.at(-1)?.w ?? 0) >= toW,
    20_000,
  );
  if (!closed) {
    // What the end of the period looked like, nobody knows: not measured,
    // which fails the limits.
    run.metrics.clockRatio = null;
    run.facts.noReadingAtEnd = true;
    return;
  }
  if (change) {
    run.metrics.oldLessonPictureS = oldLessonPictureS(
      run.session.recording.samples,
      change.clickedAt,
      change.target,
    );
  }
  const clock = readClock(run.session.recording.samples, fromW, toW);
  const frames = framesPerPlayedS(clock);
  Object.assign(run.metrics, {
    clockRatio: clock.wallRatio,
    longestStandS: clock.longestStandS,
    stoodS: clock.stoodS,
    framesDrawn: clock.frames,
    framesPerPlayedS: frames.callbacks,
    framesShownPerPlayedS: frames.shown,
    framesDropped: clock.dropped,
  });
  run.facts.clock = clock;
}

/**
 * Talks to the local lesson's proxy about damaged video pieces (see
 * fixture/serve.mjs): "pieces=1&at=57&hold=1", "hold=0", or nothing to ask
 * only. Returns how many pieces went out damaged so far.
 */
export async function damage(env: GateEnv, ask = ""): Promise<number> {
  const answer = await fetch(`${env.damageUrl}?${ask}`);
  return ((await answer.json()) as { served: number }).served;
}

/** What the player last said it plays. */
export function latestTrack(session: GateSession) {
  for (let index = session.recording.samples.length - 1; index >= 0; index--) {
    const track = session.recording.samples[index]?.track;
    if (track) return track;
  }
  return null;
}
