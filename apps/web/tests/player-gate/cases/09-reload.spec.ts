/**
 * Case 9: the player has to load the lesson it plays once more. The local
 * lesson's proxy sends one piece of picture as bytes no browser can decode
 * (fixture/serve.mjs); the player's answer to that is a reload of the same
 * lesson at the same place, one quality lower.
 *
 * Five tests: the reload heals; the fault never heals (the error message
 * must show); a click on another lesson, and on a refused one, while the
 * reload is under way (the first lesson's picture must be gone); and access
 * lost during the reload, without a click (a message must show, and no
 * picture of the lesson with it).
 *
 * Today the screen is black during the reload. That time is measured
 * (`reloadDarkS`, `reloadNoPictureS`) and has no limit yet: it is the
 * baseline for keeping the last picture on screen.
 */
import {
  clockMovesAt,
  errorMessageAfterMarkS,
  frameDrawnBetween,
  lastingMessageAt,
  longestLookGapS,
  oldPictureLooksFrom,
  pageChangedAt,
  readBackUpReload,
  readLooks,
  readPictureTime,
  readReload,
  readSound,
  readStillsOfReloads,
  secondsBetween,
  showsMessage,
} from "../support/analysis.ts";
import { BAD_PLAYERS } from "../support/bad-player.ts";
import { lessonNumber, sameCourse, type GateEnv } from "../support/env.ts";
import { gateCase, test, type CaseRun } from "../support/gate.ts";
import {
  changeLesson,
  damage,
  lessonRow,
  playedOn,
  showLessonRow,
  seekTo,
  startLesson,
} from "../support/player.ts";

const needsLocalLesson = (env: GateEnv) =>
  env.damageUrl &&
  env.refusedLesson &&
  env.lessons.length >= 2 &&
  sameCourse(env.lessons[0] as string, env.lessons[1] as string)
    ? null
    : "needs the gate's own lesson: run it with fixture/serve.mjs";

/**
 * A place in the lesson, inside a piece, with a minute to play after it. Its
 * second reload comes 4 to 5 s later: with the pattern's eight seconds that
 * looks unlike the picture from before the first (2 to 3 s), as 61 did not.
 */
const PLACE_S = 57;
/** One piece earlier: from here playback runs into the damaged piece. */
const RUN_IN_S = 53;

/**
 * Starts lesson A and moves the playhead to a place whose pieces of
 * picture the proxy damages (`pieces` of them). The proxy keeps those
 * pieces back until the playhead is there: the damaged piece is then the
 * one the player needs to play, not one far ahead, which it would only
 * steer around.
 */
async function damagedLesson(
  run: CaseRun,
  options: {
    pieces: number;
    /**
     * Plays into the damaged piece instead of a jump into it. Right after a
     * jump the browser gives a page no picture to keep (`readyState` 1), so
     * a player that keeps the last picture has none to show wrongly.
     */
    runIn?: boolean;
    /** Do not wait for the reload. */
    noWait?: boolean;
    /** A lesson to click later: its row is brought into view before. */
    nextLesson?: string;
    /**
     * The proxy keeps the lesson's further pieces back after the damaged
     * one: the reload stays open, without a picture, until
     * `staysOpenUntilPageChange`.
     */
    keepOpen?: boolean;
    /** Access is lost once the damaged piece is out (until "refuse=0"). */
    loseAccess?: boolean;
  },
): Promise<{ damagedAt: number; stopLooking: () => Promise<void> }> {
  const { session, env, lessons, metrics, facts } = run;
  const { pieces, nextLesson, keepOpen } = options;
  metrics.caseReady = null;
  if (env.badPlayer) {
    const bad = BAD_PLAYERS[env.badPlayer];
    if (!bad) throw new Error(`no such fault: ${env.badPlayer}`);
    facts.badPlayer = env.badPlayer;
    await session.page.addInitScript(
      bad[0] as (argument: unknown) => void,
      bad[1],
    );
  }
  // PLAYER_GATE_DAMAGE_AS=page, to look at by hand: a web page with 200 in
  // place of the piece (see fixture/serve.mjs).
  const as = process.env.PLAYER_GATE_DAMAGE_AS ?? "";
  await damage(
    env,
    `pieces=${pieces}&at=${PLACE_S}&hold=1&as=${as}${keepOpen ? "&then=hold" : ""}`,
  );
  const stopLooking = session.watchPicture();
  await startLesson(run, lessons[0] as string);
  if (nextLesson) {
    await showLessonRow(session, lessonNumber(nextLesson) ?? -1);
  }
  // Not long: a request kept back for seconds looks like a dead line.
  await session.watch(2_000);
  await seekTo(session, options.runIn ? RUN_IN_S : PLACE_S);
  if (options.runIn) {
    await session.until(
      ({ samples }) => (samples.at(-1)?.ct ?? 0) >= RUN_IN_S + 1.5,
      20_000,
    );
  } else {
    await session.watch(500);
  }
  const damagedAt = Date.now();
  await damage(env, options.loseAccess ? "refuse=after&hold=0" : "hold=0");
  if (!options.noWait) {
    await session.until(
      ({ samples, events }) => readReload(samples, events, damagedAt) !== null,
      40_000,
    );
  }
  return { damagedAt, stopLooking };
}

const reloadOf = (run: CaseRun, damagedAt: number) =>
  readReload(
    run.session.recording.samples,
    run.session.recording.events,
    damagedAt,
  );

/**
 * Lets the first lesson's reload go on only when the page is another
 * lesson's (see `keepOpen`). Left alone, that reload draws its first frame
 * about a second after it began, often before the page has changed: a
 * player that takes its still picture away "at the next first frame,
 * whatever lesson" would then be green by luck. Start it just before the
 * click; await the result after the case's watch.
 *
 * Returns whether the reload was still open as the page changed: the first
 * lesson drew no frame between its reload and the page change.
 */
function staysOpenUntilPageChange(
  run: CaseRun,
  damagedAt: number,
): Promise<boolean> {
  const { session, env, facts } = run;
  const fromW = Date.now();
  const changed = () => pageChangedAt(session.recording.samples, fromW);
  return session
    .until(() => changed() !== null, 30_000)
    .then(async () => {
      await damage(env, "hold=0");
      const reloadW = reloadOf(run, damagedAt)?.reloadW;
      const pageW = changed();
      if (reloadW === undefined || pageW === null) return false;
      const { samples, events } = session.recording;
      const open = !frameDrawnBetween(samples, events, reloadW, pageW);
      facts.reloadOpenS = secondsBetween(reloadW, pageW);
      facts.reloadOpenAtPageChange = open;
      return open;
    })
    .catch(() => false);
}

/** `soundBytesLastSeconds`: the sound is still decoded as the case ends. */
function soundAtEnd(run: CaseRun): void {
  const { samples } = run.session.recording;
  run.metrics.soundBytesLastSeconds = readSound(
    samples,
    (samples.at(-1)?.w ?? 0) - 3_000,
  ).bytes;
}

/** Screenshots that cannot tell the lesson's picture prove nothing. */
function picturesSeen(run: CaseRun, untilW: number): boolean {
  const before = readLooks(run.session.recording.looks ?? [], 0, untilW);
  run.facts.looksBefore = before;
  if (before.greenS > 0) return true;
  run.facts.notValid =
    "the screenshots did not show the first lesson's picture while it played";
  return false;
}

/**
 * Enough screenshots in the three seconds from `fromW` on to say what was on
 * screen. Too few just then (a busy computer): a held picture could slip
 * through, and none at all would read as "none seen".
 */
function screenSeenFrom(run: CaseRun, fromW: number): boolean {
  const { looks = [] } = run.session.recording;
  const gapS = longestLookGapS(looks, fromW, fromW + 3_000);
  run.facts.longestLookGapS = gapS;
  if (gapS <= 1) return true;
  run.facts.notValid = `${gapS} s without a screenshot in the three seconds that count`;
  return false;
}

/**
 * `oldPictureLooks`: screenshots that showed the first lesson's picture
 * from a quarter of a second after the page became another lesson's,
 * following a click at `clickedAt`. None is allowed: whatever the old
 * lesson's reload does after that, its picture has no place there.
 * Returns what the screenshots showed from then on, or null when they
 * cannot say.
 */
function oldPictureAfter(run: CaseRun, clickedAt: number, damagedAt: number) {
  const { samples, looks = [] } = run.session.recording;
  run.metrics.oldPictureLooks = null;
  if (!picturesSeen(run, damagedAt)) return null;
  const pageW = pageChangedAt(samples, clickedAt);
  if (pageW === null) return null;
  // Reported, without a limit: until the page changes, the old lesson's
  // picture is the old lesson's.
  run.metrics.oldPictureClickToPageS = readLooks(
    looks,
    clickedAt,
    pageW,
  ).greenS;
  const after = readLooks(looks, pageW, Date.now());
  run.facts.looksAfter = after;
  if (!screenSeenFrom(run, pageW)) return null;
  run.metrics.oldPictureLooks = oldPictureLooksFrom(looks, pageW);
  return after;
}

test(
  "9 a damaged piece: the same lesson is loaded once more and plays on",
  gateCase({
    id: "reload",
    skip: needsLocalLesson,
    run: async (run) => {
      const { session, env, metrics, facts } = run;
      const { damagedAt, stopLooking } = await damagedLesson(run, {
        pieces: 1,
      });
      const reloadW = reloadOf(run, damagedAt)?.reloadW;
      if (reloadW !== undefined) {
        await session.until(
          (recording) => clockMovesAt(recording.samples, reloadW) !== null,
          40_000,
        );
      }
      await session.watch(12_000);
      await stopLooking();

      const reload = reloadOf(run, damagedAt);
      facts.reload = reload;
      metrics.caseReady = (await damage(env)) >= 1 && reload ? 1 : 0;
      const { recording } = session;
      const backUp = readBackUpReload(recording.samples, recording.events);
      facts.backUp = backUp;
      metrics.backUpReloads = backUp ? 1 : 0;
      metrics.damageReloads = reload ? reload.count - (backUp ? 1 : 0) : 0;
      metrics.reloadPlaceOffS = reload?.placeOffS ?? null;
      if (!reload || reload.movingAt === null) return;
      if (backUp) {
        // It must keep the place too, and play on.
        metrics.reloadPlaceOffS =
          backUp.placeOffS === null || reload.placeOffS === null
            ? null
            : Math.max(reload.placeOffS, backUp.placeOffS);
        metrics.backUpNoPictureS = backUp.noPictureS;
      }
      // The baseline: no limit until the player keeps the picture.
      metrics.reloadNoPictureS = reload.noPictureS;
      metrics.reloadBackS = secondsBetween(reload.reloadW, reload.movingAt);
      metrics.reloadDarkS = readLooks(
        session.recording.looks ?? [],
        damagedAt,
        reload.movingAt + 2_000,
      ).darkS;
      const sound = readSound(session.recording.samples, reload.movingAt);
      metrics.soundBytesAfterReload = sound.bytes;
      metrics.silentReadingsAfterReload = sound.silentReadings;
      metrics.pictureBehindSoundS = sound.pictureBehindS;
      // What the screen showed, by the lesson time read off each
      // screenshot: a colour cannot tell a still picture from the video.
      const { samples, looks = [] } = session.recording;
      const still = readStillsOfReloads(looks, session.recording.events, [
        { ...reload, backT: PLACE_S },
        ...(backUp
          ? [
              {
                ...backUp,
                backT: samples.findLast(
                  (sample) => sample.w < backUp.reloadW && sample.ct,
                )?.ct,
              },
            ]
          : []),
      ]);
      // While the lesson loads to go back up there is no picture to read.
      const playing = readPictureTime(
        looks.filter(
          (look) =>
            !backUp ||
            look.w + (look.ms ?? 0) < backUp.reloadW ||
            look.w > (backUp.movingAt ?? Infinity),
        ),
        samples,
        reload.movingAt,
        Date.now(),
      );
      facts.pictureTime = { still, playing };
      metrics.stillOffPlaceS = still;
      metrics.pictureOffPlayheadS = playing.offS;
      metrics.looksWithoutPictureAfterReload = playing.unread;
      await playedOn(run, reload.movingAt);
      soundAtEnd(run);
    },
  }),
);

test(
  "9b a fault that never heals: the error message shows, uncovered",
  gateCase({
    id: "reload-error",
    skip: needsLocalLesson,
    run: async (run) => {
      const { session, env, metrics } = run;
      const { damagedAt, stopLooking } = await damagedLesson(run, {
        pieces: 100_000,
        runIn: true,
        noWait: true,
      });
      await session.until(
        (recording) => recording.samples.at(-1)?.error === true,
        90_000,
      );
      await session.watch(4_000);
      await stopLooking();

      metrics.caseReady = (await damage(env)) >= 1 ? 1 : 0;
      await damage(env, "pieces=0");
      const { samples, looks, events } = session.recording;
      const errorW = samples.find((s) => s.w >= damagedAt && s.error)?.w;
      metrics.messageAfterErrorMarkS = errorMessageAfterMarkS(
        samples,
        events,
        damagedAt,
      );
      metrics.errorCoveredReadings = samples.filter(
        (s) => s.error && s.errorCovered,
      ).length;
      metrics.pictureOverErrorS =
        errorW === undefined ||
        !picturesSeen(run, damagedAt) ||
        !screenSeenFrom(run, errorW)
          ? null
          : readLooks(looks ?? [], errorW, Date.now()).greenS;
    },
  }),
);

test(
  "9c another lesson clicked during the reload: the first lesson's picture is gone",
  gateCase({
    id: "reload-then-change",
    skip: needsLocalLesson,
    run: async (run) => {
      const { session, env, lessons, metrics } = run;
      const { damagedAt, stopLooking } = await damagedLesson(run, {
        pieces: 1,
        runIn: true,
        nextLesson: lessons[1],
        keepOpen: true,
      });
      const served = await damage(env);
      const stayedOpen = staysOpenUntilPageChange(run, damagedAt);
      const change = await changeLesson(run, lessons[1] as string);
      await session.watch(10_000);
      await stopLooking();

      const open = await stayedOpen;
      const after = oldPictureAfter(run, change.clickedAt, damagedAt);
      if (!after) return;
      // The second lesson's own picture was seen too.
      if (!(served >= 1 && open && after.blueS > 0)) metrics.caseReady = 0;
      await playedOn(run, change.movingAt, change);
      // The second lesson has its sound, to the end.
      metrics.silentReadingsAfterChange = readSound(
        session.recording.samples,
        change.movingAt,
      ).silentReadings;
      soundAtEnd(run);
    },
  }),
);

test(
  "9d a refused lesson clicked during the reload: the first lesson's picture is gone",
  gateCase({
    id: "reload-then-refused",
    skip: needsLocalLesson,
    run: async (run) => {
      const { session, env, metrics } = run;
      const refused = env.refusedLesson as string;
      const { damagedAt, stopLooking } = await damagedLesson(run, {
        pieces: 1,
        runIn: true,
        nextLesson: refused,
        keepOpen: true,
      });
      const served = await damage(env);
      const stayedOpen = staysOpenUntilPageChange(run, damagedAt);
      const row = lessonRow(session, lessonNumber(refused) ?? -1);
      const clickedAt = session.act("lesson-change", refused);
      await row.click({ timeout: 8_000 });
      await session.watch(10_000);
      await stopLooking();

      const open = await stayedOpen;
      if (!oldPictureAfter(run, clickedAt, damagedAt)) return;
      const latest = session.recording.samples.at(-1);
      const onRefused = latest?.path?.includes(session.scrub(refused));
      // The refusal has to be told, not only the picture taken away.
      metrics.messageOnScreen = showsMessage(latest) ? 1 : 0;
      run.facts.message = latest?.notice ?? null;
      metrics.caseReady = served >= 1 && open && onRefused ? 1 : 0;
    },
  }),
);

test(
  "9e access lost during the reload: a message shows, the picture is gone",
  gateCase({
    id: "reload-access-lost",
    skip: needsLocalLesson,
    run: async (run) => {
      const { session, env, metrics, facts } = run;
      metrics.accessLostMessageS = null;
      let damagedAt = 0;
      let stopLooking = async () => {};
      try {
        ({ damagedAt, stopLooking } = await damagedLesson(run, {
          pieces: 1,
          runIn: true,
          noWait: true,
          loseAccess: true,
        }));
        // A message that stays: one that flashes and gives way to the
        // loader again is not it.
        await session.until(({ samples }) => {
          const since = lastingMessageAt(samples, damagedAt);
          return since !== null && (samples.at(-1)?.w ?? 0) - since >= 4_000;
        }, 90_000);
      } finally {
        // The proxy serves the cases after this one too.
        await damage(env, "refuse=0");
      }
      await stopLooking();

      const { samples, looks = [], requests } = session.recording;
      const refused = requests.filter(
        (request) => request.w >= damagedAt && request.status === 403,
      ).length;
      facts.refusedRequests = refused;
      metrics.caseReady =
        (await damage(env)) >= 1 && reloadOf(run, damagedAt) && refused > 0
          ? 1
          : 0;
      const latest = samples.at(-1);
      facts.message = latest?.notice ?? (latest?.error ? "player error" : null);
      // A message that came and went again, for the result's reader.
      const first = samples.find((s) => s.w >= damagedAt && showsMessage(s));
      facts.firstMessageS = secondsBetween(damagedAt, first?.w);
      metrics.messageOnScreen = showsMessage(latest) ? 1 : 0;
      const shownW = lastingMessageAt(samples, damagedAt);
      if (shownW === null) return;
      metrics.accessLostMessageS = secondsBetween(damagedAt, shownW);
      metrics.pictureOverMessageLooks =
        picturesSeen(run, damagedAt) && screenSeenFrom(run, shownW)
          ? oldPictureLooksFrom(looks, shownW)
          : null;
    },
  }),
);
