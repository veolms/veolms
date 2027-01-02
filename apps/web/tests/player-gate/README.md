# Player gate

A real browser plays real lessons on a real site, and the run is held
against one table of limits. It is the test a player change has to pass
before a release (on a built site) and after it (on the live site).

The journeys in `../journeys` test the app against a small test API and one
short test video. They cannot see what broke the player in practice: codec
choice, DRM lessons, the device, the line, the build that really went out.
This suite starts no server. It tests whatever site it is pointed at.

## Run it

```sh
cd apps/web

# the pure parts (no browser, a second)
pnpm test:player-gate:self

# the cases, against a site
export PLAYER_GATE_URL=https://<site>
export PLAYER_GATE_LESSONS=learn/<course>/lecture-1,learn/<course>/lecture-3
pnpm test:player-gate

# one case
pnpm test:player-gate -g "7 three pause"
```

| Variable                              | Meaning                                                                                                                                                                                |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLAYER_GATE_URL`                     | Origin of the site. Without it, or without lessons, the run fails at once.                                                                                                             |
| `PLAYER_GATE_LESSONS`                 | Lesson paths, comma separated, playable without signing in. The first is the lesson every case opens. The first two must be of one course (cases 2 and 3 click from one to the other). |
| `PLAYER_GATE_HLS_LESSON`              | A lesson that plays as HLS. Without it case 5 is skipped.                                                                                                                              |
| `PLAYER_GATE_BROWSER`                 | `chrome` (default) or `msedge`: the installed browser.                                                                                                                                 |
| `PLAYER_GATE_BROWSER_PATH`            | Program file of another Chromium browser (Brave, ...).                                                                                                                                 |
| `PLAYER_GATE_BROWSER_ARGS`            | More switches for the browser, one per line. `--headless=new` runs without a window, for a server without a screen.                                                                    |
| `PLAYER_GATE_RESULTS`                 | Where results go. Default `apps/web/test-results/player-gate` (git-ignored).                                                                                                           |
| `PLAYER_GATE_PROFILES`                | Where throwaway browser profiles are made. Default: the system's temp folder.                                                                                                          |
| `PLAYER_GATE_MIN_FREE_GB`             | Free memory a case needs before it starts a browser. Default 1.5.                                                                                                                      |
| `PLAYER_GATE_MEMORY_WAIT_S`           | How long a case waits for that memory. Default 180.                                                                                                                                    |
| `PLAYER_GATE_STRICT`                  | `1`: a known fault that no longer shows fails the run.                                                                                                                                 |
| `PLAYER_GATE_OLDER_LAPTOP_REPORTS`    | Threads x GB the page is told in case 4. Default `4x8`.                                                                                                                                |
| `PLAYER_GATE_OLDER_LAPTOP_PROCESSORS` | Processors the browser may use in case 4. Default 2.                                                                                                                                   |
| `PLAYER_GATE_BUILD_DIR`               | A `build/client` folder: test that build on the site's address (see "A build that is not released yet").                                                                               |

The same names can be keys of `player-gate.local.json` in this folder
(git-ignored); an environment variable wins. In Git Bash on Windows write
lesson paths without the leading slash, or the shell turns them into file
paths.

**This repository is public. No address of a real site and no lesson path
belongs in a file here**, in code, comments, fixtures or commit messages.

The run acts as a visitor who is not signed in. It reads, plays and clicks;
it writes nothing to the site.

## The cases

| #   | Case              | What it does                                                                                                               |
| --- | ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | cold start        | Fresh profile, open the lesson, Play, watch 40 s. Also checks the player library file the page loaded for the Shaka patch. |
| 2   | lesson change     | Lesson A plays; click lesson B in the list.                                                                                |
| 3   | hover, then click | Rest the pointer on B's row for 0.3 s, then click.                                                                         |
| 4   | older laptop      | The start with no AV1 hardware decoder and two slow processors. The lesson has to play H.264 from its first reading.       |
| 5   | HLS, pick 360p    | On an HLS lesson, pick 360p fifteen seconds into play.                                                                     |
| 6   | line cut          | The line is gone for 20 s on an empty buffer, then returns.                                                                |
| 7   | pause cycles      | Three pause/play cycles (1.5 s / 1.2 s) at full quality.                                                                   |
| 8   | pick, then Auto   | Pick 360p by hand, then Auto.                                                                                              |

Every case is one browser with a fresh profile in a throwaway folder, removed
when the case ends. One case runs at a time.

## What is measured

A script placed in the page before the page's own scripts
(`support/collector.ts`) reports, about ten times a second: is the player
there, is there a picture, is the loader up, the playhead, frames drawn,
buffered seconds, and once a second the track and codec the player library
says it plays. It also reports every media event, every `veo:*` mark of the
player with its detail, and every page load. From outside, the run keeps the
requests for lesson files with their answer (never their query string: it
carries the playback token) and, in Chromium, the decoder Chrome really used.

The page is only watched. Waiting is done on those reports, not by asking
the page: a script run from outside counts as a learner's touch in the
browser and would unlock play that a real visitor has not unlocked.

`support/analysis.ts` turns a recording into numbers. In every case:

| Number                  | Meaning                                                                                                                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pageReloads`           | Page loads after the first.                                                                                                                                                                                                          |
| `lessonReloads`         | The player loaded the same lesson again in one page.                                                                                                                                                                                 |
| `refusedUnhealed`       | Lesson-file requests refused (401/403) and not served on a later try within 20 s. A refusal followed by a served retry is a silent renewal.                                                                                          |
| `blackNoLoaderOverS`    | Seconds the player was on the page with no picture and no loader, beyond 1.5 s at a time (the loader is due after 0.5 s).                                                                                                            |
| `blackAfterLoaderS`     | Black between a loader that went off and the picture, all added up; 0.5 s at most.                                                                                                                                                   |
| `playheadJumps`         | Steps of the playhead over 2 s beyond real time that no seek by the test explains.                                                                                                                                                   |
| `qualityStepsDown`      | The player lowered the quality for a slow picture.                                                                                                                                                                                   |
| `clockRatio`            | Playhead seconds per wall second of the case's last watch period, whatever the player did in it: the video plays on.                                                                                                                 |
| `frozenPictureS`        | The longest time the playhead moved while no frame was drawn: a frozen picture under running sound.                                                                                                                                  |
| `longestReadingGapS`    | The longest time the page took no reading. Longer than its limit, and the computer was too busy for the run to be a measurement.                                                                                                     |
| `framesShownPerPlayedS` | Frames the browser decoded and did not drop, per second the playhead moved: a slide show is not play. The page's own count of drawn frames (`framesPerPlayedS`) is kept with a low limit: a busy page skips many of those callbacks. |

A counter is "not measured", which fails, when the run saw nothing it could
have counted: no page load, no load mark of the player, no lesson file.
The player's own second try of a failed load (`load-retry`) is not a lesson
reload. After a seek by the test the playhead is held to the place of that
seek; a lesson change excuses steps until the new lesson's first picture.

Also reported, without a limit: pieces asked without a token and how many of
those were refused, failed requests, lesson files a server failed on, player
errors, nudges of the player's stall watchdog, the heights and codecs over
time, the decoders.

"Black" is read from the page (no decoded frame, or the video hidden), not
from the screen. A black frame that the video itself contains is not seen.

## The limits, and known faults

All limits are in `support/limits.ts`, one table. Faults are hard: none
allowed. Times are wide, because the gate runs on a laptop that does other
work, not in a lab.

No fault is excused today. One that is known and not fixed yet is listed in that table next to its
limit, by its finding number in the December 2026 player audit. While it
shows, the case is green and says "known fault". This keeps the gate green
for the right reasons.

- **The change that fixes a finding removes its entry from the table in the
  same commit.** From then on that limit is hard.
- When a known fault does not show, the run prints `UNEXPECTED PASS` with
  the finding. That is how a fix that landed (or a fault that moved) is
  noticed. `PLAYER_GATE_STRICT=1` turns it into a failure.
- A few known faults do not show in every run even unfixed (marked
  `sometimes`); their absence is reported quietly.
- A known fault excuses only what it is known to cause: where it has a
  ceiling (`upTo`), more than that fails; where it has a condition
  (`onlyWhen`), it applies only then; a number that was not measured is never excused.
- Every case but 1 and 4 also reports `caseReady`: the case really reached
  the state it tests (another lesson loaded after the click, and prepared
  by the hover; the player on 360p by the pick; 1080p and three real pauses
  and plays; the playhead standing at the test's place when the line
  returns; full quality before the pick and Auto on after it). Without it,
  a known fault could cover for a case that tested nothing.

## Results

Results and the console never hold the site's address, a lesson's path, a
media host, a query or a token: lessons are written as "lesson A", "lesson
B" and "the HLS lesson", a lesson file as a short hash of its host and
folders plus its file name, and every error text goes through one cleaner
(`makeScrub` in `support/requests.ts`). The default results folder is
git-ignored; a folder set by `PLAYER_GATE_RESULTS` may not be.

`<results>/<run id>/<case>.json` holds the verdict, every number, each check
against its limit, the state of the computer, and the player library's file
name, size, hash and patch markers. `<case>.recording.json` is the raw
recording. `summary.json` is the run in one file; it and the console list
every case that left no result as `NOT RUN` (skipped, left out by `-g`, or
ended before it could write one).

A case status is one of: `pass`, `expected-fail` (only known faults showed),
`unexpected-pass`, `fail`, `error` (the case could not be carried out; also
red), `not-valid`.

**`not-valid`**: with less than 1.5 GB of free memory a browser measures the
computer, not the player. A case waits for memory, and if it does not come,
takes no numbers and fails with "NOT VALID". Free memory and processor load
before and after are in every result.

Also not valid: the older-laptop case when the browser could not be held to
two processors (Windows: PowerShell, Linux: `taskset`; on a computer with
all its processors it would test nothing), and the line cut on a lesson of
under about three minutes.

## Browsers

The gate drives an installed Chromium browser through Playwright: Chrome
(default), Edge, or any other by its program file. Chrome's own Chromium
build is not used: it cannot play H.264.

Firefox and Safari are not covered. Playwright drives them only through its
own patched builds, which this workspace does not download. The collector
and the reading of a run use nothing Chromium-only; what would be missing
there is the decoder name, the older-laptop case and the line cut.

A window is opened: hardware video decoding is what learners have. On a
server without a screen, set `PLAYER_GATE_BROWSER_ARGS=--headless=new`; a
server without a graphics chip decodes in software, so its times and quality
steps say little about a learner's computer.

## The Shaka patch check

`support/shaka-markers.ts` holds one row per fix of
`patches/shaka-player@5.2.7.patch`. Case 1 reads the player library file the
page loaded and reports each fix as `patched`, `missing` or `unknown` (the
place of the fix is not in the file: another Shaka version). The patterns
use property names and operators only, so they hold after the web build
minifies the file again. A change to the patch file changes that table in
the same commit; `scripts/player-gate/shaka-markers.test.ts` fails when the two disagree in
number.

## A build that is not released yet

Locked lessons play only on the real site's address. To test a build before
it is released, set `PLAYER_GATE_BUILD_DIR` to its `build/client` folder:

```sh
PLAYER_GATE_BUILD_DIR=/path/to/apps/web/build/client \
PLAYER_GATE_URL=https://<site> PLAYER_GATE_LESSONS=... pnpm test:player-gate
```

The browser still opens the site's address, and `support/overlay.ts`
answers from the folder:

- a page load: the page's own prerendered file if the build has one, else
  the build's neutral shell (`__spa-fallback.html`), else `index.html`;
- any other GET whose path is a file of the folder: that file;
- a path under `/assets/` the folder does not have: 404. It is not fetched
  from the site, which would mix two builds in one page.

Everything else (the API, the media host, `/cdn/`, analytics) and every
other address goes to the network untouched.

The site registers a service worker (`/sw.js`, for the whole address). A
worker fetches on its own, past the overlay, so in this mode the browser is
started with service workers blocked. Playwright also turns the browser's
HTTP cache off for the whole run as soon as it answers requests itself,
lesson files included: a preload or warm-up that counts on the cache
behaves differently than on the released site.

An overlay run fails when the page asked for a build file the folder does
not have, or when the player library it loaded is not the folder's: such a
run is not a run of that build.

Such a run can not be mistaken for a run of what is live: its results say
`"overlay": true`, and `overlayBuild` lists the folder, its player library
file(s) and how many pages and files it answered. `playerLibrary` (the file
the page really loaded) says `fromBuildFolder`.

Not copied from the real hosting: the response headers of the build's
`_headers` file, redirects, and short links. The build must have been made
for the site it is laid over (its API address is built in).

## The reload cases (9, 9b, 9c, 9d, 9e)

They run only with the local lesson below, and guard a change that keeps
the last picture on screen while the same lesson loads again.

A damaged piece of picture at the playhead makes the player load the lesson
once more, one quality lower. Once the damaged part is behind it, the player
may load the lesson one more time to go back up in quality (it says so with
the mark `back-up`); that one is counted apart. Case 9 asks: exactly one
reload for the damage, at most one to go back up, play goes on within 2 s of
the same place after each, sound decoded and not muted, the drawn picture with
the playhead, frames drawn, the clock running. 9b never heals the fault:
the player's error message must be on screen, nothing over its button, and
no screenshot may show the lesson's picture while it is up. 9c and 9d click
another lesson, and a refused one, while the reload is under way. From the
first reading in which the page is the other lesson's, plus a quarter of a
second, no screenshot may show the first lesson's picture
(`oldPictureLooks`, max 0). A screenshot's time is written down before it
is taken, so none of those shows anything older; they are taken about every
quarter second, and a second without one in the three seconds after the
page change makes the case not valid. How long the first lesson's picture
showed between the click and the page change is reported
(`oldPictureClickToPageS`) and has no limit.
An old picture that is gone again within about half a second of the page
change can fall between two screenshots and be missed (one run of
`still-until-picture` in 9c was green that way).

Case 9 jumps to the damaged piece; 9b to 9e play into it. Right after a jump
the browser gives a page no picture to keep, so a player that keeps the last
picture would have none to show wrongly there.

In 9c and 9d the proxy keeps the first lesson's further pieces of picture
back after the damaged one, until the page is the other lesson's
(`then=hold`, rules in `support/lesson-proxy.ts`). Left alone, the reload
draws its first frame within about a second, often before the page has
changed, and a still picture taken away "at the next first frame, whatever
lesson" would be green by luck. `caseReady` is 0 when the first lesson drew
a frame between its reload and the page change.

9e loses access during the reload, without a click: from the damaged piece
on the proxy answers 403 to every lesson start, token renewal and lesson
file (`refuse=after`: once the damaged piece is out, or the player would be
refused the piece before it and never reload). A message must come up and stay (the player's error message, or
the notice the lesson page puts in the player's place, read as `notice`)
within 10 s, and no screenshot begun a quarter of a second or more after it
may show the lesson's picture. A message that flashes and gives way to the
loader again does not count. The 10 s are not measured: when this case was
written the player showed no lasting message at all (a loader, for the 90 s
the case waits), so the case is red until the player tells the learner.

What is on screen is read from small screenshots of the player area
(`support/png.ts`), so a picture held by any layer is seen, however it is
drawn. A colour tells which lesson is on screen, not whether it moves: the
lesson's small pattern goes 180 of 1920 pixels to the right every second,
so where it stands gives the lesson time of a screenshot (`Look.t`, good to
about a quarter of a second on the green lesson, and the same again every
eight seconds). Case 9 holds it against the playhead once play is back
(`pictureOffPlayheadS`; a screenshot without the picture counts in
`looksWithoutPictureAfterReload`), and, while a picture shows during the
reload, against the picture that was on screen before it
(`stillOffPlaceS`; not against the playhead, because after a seek the
screen still shows the picture from before the seek; a picture of where the
lesson goes on is right too, as the new video can be on screen a moment
before its first frame is told). That is what tells
a still picture that stays for good, a still of another place, a black
layer and a picture that comes late from a reload done well. A still of a
place a multiple of eight seconds away is not seen.

The time without a picture during today's reload (`reloadDarkS` by
screenshots, `reloadNoPictureS` by the video element) is reported and has
no limit yet. The other times have: play is back within 10 s of the reload
(`reloadBackS`), the error message is up within 2 s of the player's mark
that it gives up (`messageAfterErrorMarkS`), the picture is within 0.3 s of
the sound in either direction, and the sound is still decoded in the last
three seconds (`soundBytesLastSeconds`). The lesson clicked during a reload
starts at its start, is not muted, and never shows the old lesson's file
for more than 0.3 s.

`PLAYER_GATE_BAD_PLAYER` puts a fault into the page
(`support/bad-player.ts`, never part of the player) to prove these cases
see it. Such a run must end red where the table says so:

| Fault                 | What it does                                                                         | Must be red in    | Must stay green in |
| --------------------- | ------------------------------------------------------------------------------------ | ----------------- | ------------------ |
| `held-picture`        | A still of the last frame for three seconds at least, whatever happens meanwhile.    | 9b, 9c, 9d, 9e    |                    |
| `still-until-picture` | A still until any video has a picture again, whatever lesson is on the page by then. | 9b, 9c, 9d, 9e    | 9                  |
| `still-forever`       | A still that never goes.                                                             | 9, 9b, 9c, 9d, 9e |                    |
| `wrong-place`         | After a reload, play goes on half a minute further on.                               | 9                 |                    |

`still-until-picture` in case 9 is a reload done the wanted way: if that
run is red, the gate would fail a good player.

9d also asks that the refusal is told: the page's notice has to be on
screen as the case ends (`messageOnScreen`).

## A local lesson

A run on the live site depends on the line and on the lessons that are free
today. The gate can also bring its own lesson to a site that runs on this
computer, so it can be run before anything is deployed.

```sh
cd apps/web
node tests/player-gate/fixture/generate.mjs        # once; about a minute
node tests/player-gate/fixture/serve.mjs http://localhost:<web> http://localhost:<api> /learn/<course>
node tests/player-gate/fixture/serve.mjs http://localhost:<web> http://localhost:<api> /learn/<course> -g "1 cold"
```

**`fixture/generate.mjs [seconds]`** makes the lesson with ffmpeg into
`fixture/out/` (git-ignored, about 400 MB; no media file is committed):

- two pictures at 30 fps: a small `testsrc2` pattern (with a running clock)
  moving over a green ground (`out/a`) and over a blue ground (`out/b`),
  so a screenshot tells at a glance which lesson is on screen; sound a
  100 ms beep at each full second;
- 1080, 720, 480 and 360, each in H.264 and AV1, key frames every 2 s;
- DASH by ffmpeg's own muxer (4 s pieces, one adaptation set per codec),
  and HLS as MPEG-TS with the same H.264. No packager program is needed.

Only eight seconds of picture are encoded. The lesson (264 s by default,
enough for the line cut) is that stretch repeated by stream copy, so the
pattern's clock starts again every eight seconds; the sound is encoded at
full length. On a busy server the whole run takes a little over a minute.

**`fixture/serve.mjs <web> <api> </learn/course> [playwright arguments]`**
starts no site. It starts a
small proxy on 127.0.0.1 and runs the gate with the browser sent through
that proxy (`--proxy-server`, added to `PLAYER_GATE_BROWSER_ARGS`). The page
and its addresses stay as they are. The proxy

- answers a lesson's start request (`playback-bootstrap`) with a generated
  lesson: every lesson of the course plays the green one, but lesson 3
  plays the blue one, lesson 5 plays as HLS, and lesson 7 is refused (403);
  when the test says access is lost, every lesson is, with its token
  renewal and its files;
- sends the next video pieces damaged when the test asks for it
  (`PLAYER_GATE_DAMAGE_URL`), marked no-store, and keeps the pieces after
  them back when asked to;
- refuses to start for a site that is not on this computer;
- serves the lesson's files under `/gate-lesson/` on the site's address;
- passes everything else of the site and its API on unchanged, the API
  calls with `PLAYER_GATE_COOKIE` when it is set (the cookie of a learner
  signed in on that site), so the course's lesson list is the site's own;
- answers 502 for any other address.

It sets `PLAYER_GATE_URL`, `PLAYER_GATE_LESSONS` (lessons 1 and 3 of the
course) and `PLAYER_GATE_HLS_LESSON` (lesson 5) itself. The site has to be a
local one. The course needs seven lessons that the learner may open.

What this lesson cannot show: a locked (`cbcs`) lesson, token renewal, the
real media host and line, and anything that depends on the length or
content of real lessons. Those stay with the runs on the real site.

Not built:

- **Reading the picture in every case.** Only case 9 reads the lesson time
  off its screenshots (see the reload cases), to about a quarter of a
  second and within the pattern's eight seconds. Everywhere else a frozen
  picture is found from the frame count only (`frozenPictureS`).
- **An encrypted lesson (cbcs).** ffmpeg's muxer writes `cenc` (AES-CTR)
  only, so this needs a packager (Shaka Packager, raw key mode), which this
  workspace does not download by itself, and the private repository's
  plugin that plays locked lessons.
