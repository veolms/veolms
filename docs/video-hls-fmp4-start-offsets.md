# Next.js lessons: sound ahead of the picture (fMP4 HLS start offsets)

Written 2026-12-16. Branch `fix/hls-fmp4-start-offsets-2026-12-16` (core),
local only. Follows `docs/video-hls-av-sync.md` (branch
`fix/playback-rate-av-sync-2026-12-15`), section 6.

## In short

Lessons the YouTube importer publishes as fMP4 HLS (all 84 Next.js lessons
on prod) play the sound **about 60-80 ms before the picture** in Chrome.
Measured, not estimated (table below). The importer now writes the files so
that sound and picture start together in every player. The 84 published
lessons stay wrong until they are repackaged or moved to DASH: that needs
the owner's OK (plan in section 4).

## 1. Cause

ffmpeg's HLS muxer (`-hls_segment_type fmp4`) puts both tracks on one
timeline and shifts it so nothing starts below zero. The picture starts
2 frames late (B-frame delay, 83 ms at 24 fps) and the sound 23 ms early
(AAC priming, 1024 samples). ffmpeg writes those starts as **MP4 edit
lists**: picture "empty 83 ms, then from 83.3 ms", sound "empty 60 ms".
The real Next.js files have exactly this layout.

Chrome's media source ignores an edit list with an empty entry. So the
picture's first frame lands 83 ms in, the sound's priming at 0 and its
first real sample at 23 ms: the sound is 60 ms early. DASH files are fine
(one edit per track, no empty entry, which Chrome does apply).

`use_editlist=0` alone (what was tried on 16 Dec, given at the top level,
where the HLS muxer does not pass it on) changes nothing. Given to the
segment muxer, it drops the edit lists **and** the offsets: still 60 ms
early, and the first piece then disagrees with the rest by 60 ms.

## 2. Fix

`apps/api/src/lib/media-tools/fmp4.ts`, `FMP4_HLS_START_IN_TIMESTAMPS_ARGS`,
used by both ffmpeg calls (`clear-hls.packager.ts` on the API,
`import-youtube.ts` in the CLI):

```
-hls_segment_options use_editlist=0:movflags=+frag_discont+negative_cts_offsets
```

- `use_editlist=0`: no edit lists.
- `frag_discont`: each fragment's decode time (`tfdt`) is the real start:
  sound at 60.1 ms, picture at 83.3 ms.
- `negative_cts_offsets`: the B-frame delay is in the composition offsets
  (trun version 1, as in CMAF) instead of an edit list.

The HLS muxer's own `movflags` (`frag_custom+dash+delay_moov`) are kept:
same boxes (`styp`, `sidx`, `moof`) and the same playlist, byte for byte,
except the `ftyp` brand (`iso6`) and the missing `edts`.

Test: `clear-hls.packager.test.ts` packages a muxed TS ladder (H.264 with
B-frames, AAC 44.1 kHz) with the real packager and checks: no `elst`, and
the sound after priming starts with the first frame (within 2 ms). It fails
without the fix. Skipped when ffmpeg is not on PATH.

## 3. Measurements

Method as in `video-hls-av-sync.md` section 7 (brightness ramp + 1 kHz
beep each second, rVFC + AudioWorklet, Chrome via Playwright, Shaka 5.2.7
in sequence mode like prod), with one change: the absolute value drifts
±20-40 ms between pages and even within one page, so each page plays MP4
first and last and each format in between, and the result is the format's
median **minus MP4's** in the same page. Positive = sound later than in
MP4, negative = sound early. Test video: 24 fps H.264 High with B-frames,
AAC 44.1 kHz, 180 s. Values: mean over pages (5 pages at 0 s, 10 at 90 s;
remux 6), in ms.

| Format                                           | Start 0 s | Start 90 s |
| ------------------------------------------------ | --------- | ---------- |
| DASH (ffmpeg, reference)                         | +11       | -1         |
| fMP4 HLS, CLI path (MP4 in), **before**          | -57       | -80        |
| fMP4 HLS, API path (TS ladder in), **before**    | -70       | -83        |
| fMP4 HLS, CLI path, **after**                    | -11       | -12        |
| fMP4 HLS, API path, **after**                    | -2        | -11        |
| Published "before" files remuxed (plan B), after | -         | -21        |

Before → after moves the sound by 60-70 ms, as the box arithmetic says
(60.1 ms). The "after" readings jump between two levels about 40 ms apart
(for example 67 or 107 against DASH's 90), so this method cannot resolve
anything under ~20 ms. The after files may still be up to one AAC frame
(23 ms) early, or exactly in sync; the boxes say in sync. Either way it is
under the ~45 ms sound-first limit people notice (ITU-R BT.1359); before
was well over it. Raw lines: section 6.

Box check (first piece): before, picture `tfdt` 0 + CTS 83.3 ms and sound
`tfdt` 0, both with empty edits. After, picture starts 83.33 ms, sound
60.11 ms + 23.22 ms priming = 83.33 ms, no edit lists. The real packager's
output is byte-identical to the measured "after" files.

Not checked: Safari / iOS (they honour edit lists, so "before" was likely
in sync there; "after" has no edit lists and the same starts, so it should
stay in sync, but nobody has looked), Firefox, Android WebView.

## 4. Plan for the 84 published Next.js lessons (needs the owner's OK)

Nothing on prod has been touched. Two ways:

**A. Switch them to the DASH encodes that already exist (preferred).**
The Next.js course was re-encoded on the old Mumbai VPS (28 Nov - 11 Dec)
with the JS/TS settings and uploaded to `procodrr-media-v2` under
`jsv2u-<id>/` (13 GB, "pending, not switched" in the 5 Dec R2 review). DASH plays in sync
(measured on 16 Dec for JS/TS), gives AV1 and Opus, and is how every other
course is served.

1. Read-only check: every one of the 84 lessons has a complete v2 folder
   (manifest, all qualities, subtitles moved as for TS/RegEx) and seek
   previews (storyboards step, see the 21 Days course).
2. On dev: switch 2-3 lessons, play, seek, change quality, download; run
   the sync measurement against one.
3. Owner OK, then switch on prod the same way as the TS/RegEx switch
   (new `video_outputs` row per lesson, old HLS folder kept for rollback).
4. S9#9 gets its own new media row (owner decision of 28 Nov).

**B. Remux the existing HLS (if A is not ready).** No re-encode: for each
lesson and rendition, `ffmpeg -i <rendition>.m3u8 -c copy` with the same
options as the importer into a new folder (for example `.../v3/`), new
master with the same CODECS, new `video_outputs` row pointing at it. ffmpeg
reads the old edit lists correctly, so the result matches a fresh package
(checked: within 0.2 ms). About 27 h of video, roughly 1 GB per video hour of copy
traffic each way (about 27 GB), minutes per lesson. Captions stay where they are. Rollback: point
the output row back at `v2/`. Seek previews are tied to the output id and
must be copied or regenerated.

Either way: purge the CDN cache for the changed manifests, and keep the old
folders until a week of no complaints.

## 5. Releasing the importer change

Merge this branch into dev, check one new import on dev.veolms.org
(Chrome + Safari), then dev → main. Only newly imported videos change. The
ffmpeg on the servers must know `-hls_segment_options` (check with
`ffmpeg -h muxer=hls`; the auto-downloaded build has it). Without it the
import fails with an error, it does not publish a wrong file.

## 6. Raw measurements (16 Dec, Chrome on Windows)

Per page: MP4 median first and last, then each format minus the first MP4
(range of single beeps in brackets). `cli`/`api` = before, `fixcli`/`fixapi` =
after, `remux` = a "before" folder remuxed with the new options.

```
page 0 start=0: mp4=73 dash=+19(92..92) cli=-48(25..26) fixcli=+5(78..79) api=-54(18..58) fixapi=+6(78..122) mp4=109
page 1 start=0: mp4=69 dash=+20(89..90) cli=-40(29..29) fixcli=-2(67..68) api=-57(11..12) fixapi=+37(105..106) mp4=96
page 2 start=0: mp4=65 dash=+33(97..98) cli=-47(17..18) fixcli=+14(71..79) api=-49(8..55) fixapi=+15(72..80) mp4=104
page 3 start=0: mp4=79 dash=+27(106..106) cli=-20(20..59) fixcli=+6(85..85) api=-59(20..20) fixapi=+4(81..83) mp4=101
page 4 start=0: mp4=80 dash=+30(109..110) cli=-57(23..23) fixcli=-5(74..118) api=-60(20..59) fixapi=-2(77..121) mp4=100
MEDIAN vs MP4: dash 27 [19,20,33,27,30] | cli -47 [-48,-40,-47,-20,-57] | fixcli 5 [5,-2,14,6,-5] | api -57 [-54,-57,-49,-59,-60] | fixapi 6 [6,37,15,4,-2]
page 0 start=90: mp4=89 dash=-2(87..87) cli=-43(46..46) fixcli=+17(63..107) api=-78(11..11) fixapi=-22(67..67) mp4=96
page 1 start=90: mp4=91 dash=-2(89..90) cli=-86(4..44) fixcli=+10(101..102) api=-81(9..10) fixapi=-26(64..65) mp4=94
page 2 start=90: mp4=98 dash=-2(96..96) cli=-90(7..8) fixcli=-33(64..108) api=-91(7..46) fixapi=-30(68..68) mp4=91
page 3 start=90: mp4=91 dash=+8(99..100) cli=-86(5..45) fixcli=-24(67..67) api=-82(9..10) fixapi=-22(68..69) mp4=87
MEDIAN vs MP4: dash -2 [-2,-2,-2,8] | cli -86 [-43,-86,-90,-86] | fixcli 10 [17,10,-33,-24] | api -81 [-78,-81,-91,-82] | fixapi -22 [-22,-26,-30,-22]
page 0 start=90: mp4=40 dash=+21(61..62) fixcli=+26(66..67) fixapi=+27(67..68) remux=+30(69..70) cli=-33(7..7) mp4=87
page 1 start=90: mp4=97 dash=-7(89..91) fixcli=-30(66..67) fixapi=+6(103..104) remux=-34(62..63) cli=-91(6..45) mp4=91
page 2 start=90: mp4=96 dash=-4(92..93) fixcli=-32(63..107) fixapi=-28(67..69) remux=-27(69..69) cli=-93(3..43) mp4=90
page 3 start=90: mp4=86 dash=+6(91..92) fixcli=+21(107..107) fixapi=-19(67..67) remux=-18(68..68) cli=-79(6..46) mp4=90
page 4 start=90: mp4=96 dash=-8(88..89) fixcli=-31(65..65) fixapi=+12(108..108) remux=-28(68..68) cli=-87(9..10) mp4=89
page 5 start=90: mp4=103 dash=-13(90..91) fixcli=-34(68..69) fixapi=+2(105..106) remux=-37(65..66) cli=-95(7..47) mp4=94
MEDIAN vs MP4: dash -4 [21,-7,-4,6,-8,-13] | fixcli -30 [26,-30,-32,21,-31,-34] | fixapi 6 [27,6,-28,-19,12,2] | remux -27 [30,-34,-27,-18,-28,-37] | cli -87 [-33,-91,-93,-79,-87,-95]
```
