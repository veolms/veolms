# Lesson video: sound behind the picture, and the playhead jumping ahead (HLS lessons)

Written 2026-12-16. Branch `fix/playback-rate-av-sync-2026-12-15` (core).
For anyone who works on the player, the encoders or a Shaka upgrade.

## In short

Learners on the React course said the sound came after the lips, most
visible at 1.15x and up (ticket 13 Dec, React lecture 23, with a phone
video). Three player bugs were found and fixed. All three are in how Shaka
plays **HLS** lessons. DASH lessons (JavaScript, TypeScript, RegEx, Node.js,
MongoDB, security, auth, payments) were measured and play in sync, in H.264
and AV1, including the switch from AV1 to H.264.

| #   | What a learner gets                                                                                    | Lessons hit                                   | Fix                     |
| --- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------- | ----------------------- |
| A   | Sound 15-65 ms after the picture, from every seek or quality change until the next one                 | HLS with MPEG-TS pieces: React (55), Git (13) | Shaka patch             |
| B   | After picking a quality, the time jumps ahead (seen: 6:07 to 15:22); the lesson "ends" that much early | Every HLS lesson: React, Git, Next.js (84)    | Shaka patch             |
| C   | After an automatic step-down, sound off by up to 35 ms until the next seek                             | All lessons, from the 15 Dec step-down        | `selectStepDownVariant` |

One more problem was found and is **not** fixed here (section 6): Next.js
lessons (fMP4 HLS from the YouTube importer) probably play the sound about
60 ms early. That needs a packager change and repackaging.

## 1. Which lessons use which format (prod, 16 Dec)

From `video_outputs` (latest row per video), published lessons only:

| Course                                     | Format               | Lessons |
| ------------------------------------------ | -------------------- | ------- |
| React                                      | HLS, MPEG-TS pieces  | 55      |
| Git and GitHub                             | HLS, MPEG-TS pieces  | 13      |
| Next.js                                    | HLS, fMP4 (muxed)    | 84      |
| Node.js, MongoDB, security, auth, payments | DASH, encrypted      | ~1000   |
| JavaScript, TypeScript, RegEx, 21 Days     | DASH (v2, H.264/AV1) | ~290    |

A few lessons in other courses are HLS too (4 Node.js, 1 networking, 1 auth).

## 2. Bug A: sound late on MPEG-TS lessons

**What happens.** An MPEG-TS piece holds picture and sound together. Shaka
cuts it into two streams (one SourceBuffer for picture, one for sound),
because Chrome cannot take TS. Core plays HLS in "sequence mode"
(`manifest.hls.sequenceMode: true` in `shaka-internal.ts`, added 24 Nov
against decode errors on old encodes). In sequence mode, after every seek
or quality change, Shaka tells both buffers "the first sample you get now
starts at the piece's start time". But inside every piece the sound starts
a little **before** the first picture: 15-32 ms in React lecture 23 (ten
pieces checked across 1080p and 360p), 23-65 ms in a test file. So the
first sound sample was placed at the time of the first picture, and the
whole sound track sat that much late. Shaka has a correction for this, but
it skips it when it has split the piece (`!needSplitMuxedContent_`), and it
only corrects more than 150 ms.

**Fix** (`patches/shaka-player@5.2.7.patch`, `media_source_engine.js`):
when the piece was split, place the sound earlier by the piece's own head
start: first picture PTS minus first sound PTS, read from the TS parser
Shaka already ran on that piece. It must be the picture's PTS, not its DTS
(Shaka's "timestamp" for video is the DTS: 118.733 vs 118.8 in the test;
using it moved the sound the wrong way).

**Measured** (sound minus picture in ms; plain MP4 is the reference and
reads 70-190 ms here because the measurement has its own constant that grows with speed; what
matters is the gap to MP4 in the same row):

| Start, speed | MP4 | Before (prod) | After |
| ------------ | --- | ------------- | ----- |
| 60 s, 1x     | 71  | 134           | 67    |
| 120 s, 1x    | 70  | 142           | 80    |
| 60 s, 1.15x  | 107 | 170           | 107   |
| 120 s, 1.15x | 107 | 163           | 108   |
| 60 s, 2x     | 192 | 239           | 190   |

Before: 47-72 ms behind MP4. After: within about 10 ms of MP4, the noise
between runs.

## 3. Bug B: the playhead jumps ahead after a quality change

**Seen on prod**, React lecture 23, as a learner: playing at 5:49, Quality
→ 360p. 18 s later the time jumped from 6:07 to 15:22 while the picture
went on from 6:07. The buffer showed the hole: `315.9-369.0, 922.7-1392.0`.

**What happens.** In sequence mode the browser puts every new piece right
after the **last frame it was ever given**, not where the buffer now ends.
When the player changes quality it keeps a few seconds ahead and cuts the
rest (`selectVariantTrack(track, true, margin)`). The cut does not move the
browser's "last frame" mark, so the new quality landed after the old
buffer's far end (a minute or more ahead), leaving a hole that the player
jumps over. Shaka resets the placement after a seek or its own automatic
switch, but not after this cut. Everything after the jump is shifted: the
seek bar, subtitles, saved progress, and the lesson stops early.

Core makes this cut when a learner picks a lower quality (keeps 20 s), when
a learner picks a higher one on most paths, and (since the 15 Dec branch)
when Auto steps down at high speed. A learner's switch to a higher quality
"at once" (margin 0) was safe, because a full clear goes through a seek.

**Fix** (same patch, `streaming_engine.js` `clearBuffer_`): after cutting the
buffer ahead, mark the stream as seeked, so the next piece is placed at its
own start time, as after a seek. Inside the media engine that flag only
triggers this placement (and, with `crossBoundaryStrategy` other than the
default, a period reset, which core does not use).

**Measured** (test lesson, 360p→720p while playing at about 66 s):

| Cut kept ahead       | Before                                    | After                            |
| -------------------- | ----------------------------------------- | -------------------------------- |
| 1.5 s (step-down)    | time 65.6 → 129.8 in 3 s; ends 60 s early | 65.9 → 84.0 in 18 s; ends at 240 |
| 20 s (learner, down) | hole 86-128, jump at 86 s                 | no hole                          |
| 0 (learner, up)      | fine                                      | fine                             |
| same quality, 1.5 s  | time 65.9 → 129.8                         | 65.9 → 78.0 in 12 s              |

## 4. Bug C: sound shifted after an automatic step-down

The 15 Dec step-down (`selectStepDownVariant`) cut the buffer 1.5 s ahead.
Shaka fetches the whole piece holding the cut, and that piece can start at
or behind the playhead. It is then appended over sound the browser is
already playing, and the sound moved by -7 to +34 ms (measured, depending on
where the switch fell), until the next seek. A piece starting more than
about 1 s ahead changed nothing (72 → 72).

**Fix** (`ShakaVideoEngine.ts`): cut just past the first piece start at
least 1.5 s ahead (`nextSegmentStart`, the rule learner-picked switches
already use). The lower quality now arrives at that piece start, at most one
piece (5-6 s) later. Without segment information it falls back to 1.5 s.

## 5. H.264, AV1 and DASH checks

Made from the same test video, packaged like prod: separate picture and
sound, CMAF, H.264 with B-frames and an edit list, AV1 (svt-av1), Opus and
AAC. Sound minus picture, ms:

| Case                           | Start 0   | Start 120 | Note                                                       |
| ------------------------------ | --------- | --------- | ---------------------------------------------------------- |
| MP4 reference                  | 81        | 73        |                                                            |
| DASH H.264 + Opus              | 66        | 65        |                                                            |
| DASH AV1 + Opus                | 71        | 63        |                                                            |
| DASH H.264 + AAC               | 77        | 71        |                                                            |
| DASH AV1 + AAC                 | 68        | 70        |                                                            |
| AV1 → H.264 reload, mid-lesson | 66 → 61   | 72 → 65   | the codec fallback; same as H.264 → H.264 reload (64 → 72) |
| Rates 1.15x / 2x (H.264 + AAC) | 106 / 189 |           | equal to MP4 at the same rate                              |

All within the run-to-run noise of each other: no DASH or codec problem.
Not covered: the real encrypted files (the test files are clear), and the
prod Opus track, which has no edit list (its 312-sample pre-skip, 6.5 ms,
is not applied; too small to see).

## 6. Not fixed: Next.js lessons (fMP4 HLS)

These come from the YouTube importer (`clear-hls.packager.ts`,
`import-youtube.ts`: ffmpeg `-hls_segment_type fmp4`). ffmpeg writes the
start offsets as MP4 edit lists: picture "empty for 83 ms, then from
83.4 ms", sound "empty for 60 ms". Chrome ignores these in MSE, so the
picture's first frame lands 83.4 ms in and the sound at 0: about 60 ms early
by that arithmetic. A test file built the same way measured 35-39 ms early
against DASH (its offsets are smaller: 66.7 ms and 43 ms). Writing the files
without edit lists (`use_editlist=0`) changes nothing; the offsets have to
go into the sound's start time (`tfdt`). This is a packager change plus
repackaging the 84 lessons (or moving them to DASH): it needs an owner
decision.

## 7. How it was measured

- A 240 s test video: picture brightness ramps 16 → 235 once a second
  (`geq=lum='16+219*mod(T,1)'`), and a 1 kHz beep of 50 ms at every whole
  second. Packaged as MP4, HLS TS (5.33 s pieces, B-frames, AAC 44.1 kHz),
  fMP4 HLS, and DASH as above.
- In the page: `requestVideoFrameCallback` reads each shown frame's
  brightness (its position within the second) and when it is on screen; an
  AudioWorklet finds each beep's start and converts it to page time with
  `AudioContext.getOutputTimestamp()` plus `outputLatency`. The offset is
  the picture's position at the moment the beep is heard. About ±1 ms
  within a run; the constant drifts ±10 ms between runs, so always compare
  to MP4 (or to "before") in the same series.
- The same Shaka build the site uses (`dist/shaka-player.compiled.js`),
  in sequence mode for HLS like prod. Playwright drives Chrome.
- The piece head starts: `ffprobe -show_entries packet=pts_time` on the
  first audio and video packet of each piece.

## 8. Releasing it

1. Core: merge this branch. `pnpm install` applies the patch.
2. **Cloud must register the patch too.** Its own `pnpm install` relinks
   `core/packages/*` from cloud's workspace, so without this the website is
   built with plain Shaka. In cloud's `pnpm-workspace.yaml`:
   `patchedDependencies: { "shaka-player@5.2.7": core/patches/shaka-player@5.2.7.patch }`,
   then `pnpm install` to refresh `pnpm-lock.yaml` (CI installs with
   `--frozen-lockfile`), in the same change as the core pin bump.
3. Check on dev: React lecture 23, play, Quality → 360p, watch the time for
   30 s: it must keep counting from where it was.
   After any release, run
   `node apps/web/scripts/check-released-player.mjs https://example.com [build]`:
   it tells whether the page served there loads the patched Shaka, and whose
   player it is (`build`: what the release's own `player-build.txt` says).
4. **Shaka upgrade:** the patch is for 5.2.7. `shaka-patch.test.ts` fails
   when it is missing. Re-check both bugs on the new version (they are
   upstream bugs; worth reporting to shaka-project) and port the patch.

## 9. Files

- `patches/shaka-player@5.2.7.patch`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`:
  the Shaka fixes A and B (minified build that runs, plus the readable
  `lib/` sources).
  Since 29 Dec 2026 it also holds a DASH fix (veolms#92): Shaka counted a
  piece's size in bits, not bytes (still so in its newest version), and so
  hardly ever dropped a piece too big for a line that got slower. An
  automatic change of quality drops the piece under way only when it would
  come too late and the other one sooner. Since 30 Dec 2026 the video held
  counts for as long as it lasts at the speed it plays (at 2x, half).
  Since 31 Dec 2026 also a fix for locked lessons that Shaka decrypts itself
  (Apple browsers): it damaged pictures with several protected ranges, as
  AV1 has with several tiles. Fixed in Shaka 5.3.0: drop it when upgrading.
  Since 2 Jan 2027 it also decrypts sound in one call for each frame, not one
  for each 16 bytes: same bytes, about a tenth of the processor time in Node.
- `packages/video-player/src/engines/shaka/ShakaVideoEngine.ts`:
  `selectStepDownVariant` cuts at a piece start (fix C).
- Tests: `__tests__/step-down-variant.test.ts` (cut position),
  `__tests__/shaka-patch.test.ts` (the patch is in the build).
