# PRD: VeoLMS Media Worker

**Date:** 2026-12-07 · **Status:** being implemented on `feat/media-worker`

VeoLMS ships its own FFmpeg media worker so a self-hosted install can turn uploaded lessons into HLS without AWS MediaConvert. The same worker runs either next to the API on one VPS or on any other machine that can reach the database and storage. An admin sets one site-wide transcoding profile (Coding / screen, Slides, Camera, High quality, or an Advanced one) with the exact qualities to produce, from 144p to 2160p. The worker also processes audio lessons and image variants.

## Problem today

- `VIDEO_DISPATCH_STRATEGY` offers `mediaconvert` (AWS only), `distributed` (needs an external Fleet Manager or Lambda) and `direct`, a stub that logs and does nothing (`packages/services/src/video/direct.dispatcher.ts`).
- A self-hoster without AWS has no way to process a lesson video.
- Every job uses one hard-coded ladder, `360p, 720p, 1080p` (`VIDEO_QUALITIES` in `apps/api/src/modules/media/media.service.ts`).
- `QUALITY_PROFILES` in `packages/contracts/src/media.ts` defines eight levels, but nothing lets staff pick them.

## Reused

- `video_jobs` in Postgres: status, attempts, `max_attempts`, `progress_percent`, `worker_id`, one active job per video (unique index).
- The claim pattern of the notification worker and the YouTube importer: `FOR UPDATE SKIP LOCKED` with a lease.
- `apps/api/src/lib/media-tools`: FFmpeg binary resolution and process runner.
- The safe-replacement and progress rules in `docs/video-upload-prd.md`. The worker must satisfy them.

## Goals

1. Works out of the box on one VPS with FFmpeg present.
2. Scales out: a second machine given `DATABASE_URL` and storage credentials picks up jobs with no change on the API.
3. Staff control the output: built-in profiles, a quality ladder per profile, Advanced profiles with every option.
4. Automatic: attaching a video/audio to a lesson queues a job with the site profile.
5. Safe under failure: expired leases are reclaimed; a ready video stays playable while a replacement processes.
6. One app, `apps/media-worker`, serves both modes.

## Non-goals (v1)

- Removing MediaConvert or the distributed dispatcher.
- Extra FFmpeg arguments for non-admins, or on by default.
- DRM in the worker (DRM stays MediaConvert-only; worker produces clear HLS).
- Live streaming, trimming, editing. Converting PPT/PDF (served directly).
- Auto-scaling machines. Cloud-only features (belong in `veolms-cloud`).

## Deployment modes

Postgres is the only queue. The API writes a `video_jobs` row; any running worker claims it. No HTTP call from API to worker.

`VIDEO_DISPATCH_STRATEGY=worker` replaces the `direct` stub. Its `dispatch()` only sends `NOTIFY veolms_media_jobs`; workers `LISTEN` and also poll every `MEDIA_WORKER_POLL_SECONDS` (default 5).

| Mode                   | How it runs                                                                                                                                                                | Needs                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| A. Same VPS as the API | pm2 app `veolms-media-worker` in its own file `media-worker.config.cjs` (the API's `ecosystem.config.cjs` is unchanged). Operator runs `pm2 start media-worker.config.cjs` | Same `.env`, FFmpeg on the VPS (auto-download if missing)                                          |
| B. Another machine     | Docker image `veolms/media-worker`, or `pnpm --filter @veolms/media-worker start`                                                                                          | `DATABASE_URL` (restricted `veolms_media_worker` role), storage credentials, outbound network only |

### Worker configuration

| Env                           | Default  | Meaning                                                                      |
| ----------------------------- | -------- | ---------------------------------------------------------------------------- |
| `DATABASE_URL`                | required | Same database as the API. Remote workers use the `veolms_media_worker` role. |
| `STORAGE_*`                   | required | Same bucket as the API.                                                      |
| `MEDIA_WORKER_CONCURRENCY`    | 1        | Jobs at once.                                                                |
| `MEDIA_WORKER_THREADS`        | 0 (auto) | FFmpeg `-threads` per job.                                                   |
| `MEDIA_WORKER_NICE`           | 10       | OS priority of FFmpeg.                                                       |
| `MEDIA_WORKER_HWACCEL`        | `none`   | `none`, `nvenc`, `qsv`, `vaapi`.                                             |
| `MEDIA_WORKER_TAGS`           | empty    | Comma list; a profile can require a tag.                                     |
| `MEDIA_WORKER_TMP_DIR`        | OS temp  | Scratch space; free-disk check before claim.                                 |
| `MEDIA_WORKER_NAME`           | hostname | Shown in the staff worker list.                                              |
| `MEDIA_WORKER_POLL_SECONDS`   | 5        | Poll interval besides LISTEN.                                                |
| `MEDIA_WORKER_DRAIN_SECONDS`  | 60       | Grace on SIGTERM before releasing jobs.                                      |
| `MEDIA_WORKER_ALLOW_RAW_ARGS` | false    | Honour Advanced profiles' extra FFmpeg arguments.                            |

### Claim, lease, heartbeat

1. Select the oldest `queued` job whose `required_tag` the worker has (or null), `FOR UPDATE SKIP LOCKED`; set `status=provisioning`, `worker_id`, `lease_expires_at = now() + 2 min`, `attempts = attempts + 1`, `started_at` (whole milliseconds). A job needs free scratch space of 3 × its source + 512 MiB; one skipped only for that stays `queued` and the worker logs a warning naming it (at most every 5 minutes).
2. While FFmpeg runs: renew the lease, write `progress_percent`, `stage`, `heartbeat_at` every 10 s.
3. A sweeper (API background jobs) returns expired-lease jobs to `queued`, or `failed` once `attempts >= max_attempts`.
4. Every status write is fenced on `worker_id` + `attempts` + `started_at` (the claim), so a worker that lost its lease cannot overwrite a newer attempt, also after Retry has reset `attempts`.
5. Output goes under `<output_prefix>/a<attempt><claim time in ms>/`, a new folder for every claim (a released or retried job never writes over files already published); ready only after master and every rendition playlist are verified in storage.
6. SIGTERM: stop claiming, let running jobs finish up to `MEDIA_WORKER_DRAIN_SECONDS`, then release them to `queued` (attempt not counted).
7. Cancel: the media stays `ready` if it can already play (also when `first_ready` published during the cancel), else it becomes `failed`.

## Transcoding profiles

- **Simple (built-in) profiles**: Coding / screen, Slides / PPT, Camera, High quality. Each carries its own ladder (rungs + bitrates). Staff may only tick rungs on/off. Built-ins cannot be deleted, only hidden.
- **Advanced profile**: created from any profile; unlocks every rung's size/bitrates/fps, every encoder option, and (admins only) extra FFmpeg arguments.
- The built-in definitions live in `@veolms/contracts` (`BUILTIN_TRANSCODING_PROFILES`).

| Profile         | FPS cap        | Audio                    | Encoder hints                                                                                   |
| --------------- | -------------- | ------------------------ | ----------------------------------------------------------------------------------------------- |
| Coding / screen | 25             | Mono AAC 64 kbps, 48 kHz | x264 `veryslow`, capped CRF 24, keyframe and segment 6 s, High profile, level 4.1 up to 1080p30 |
| Slides / PPT    | 15             | Mono AAC 96 kbps         | `-tune stillimage`, keyframe interval 6 s                                                       |
| Camera          | 30             | Stereo AAC 128 kbps      | `-tune film`                                                                                    |
| High quality    | source, max 60 | Stereo AAC 192 kbps      | `-preset slow`, capped CRF 20                                                                   |

Ladder (video kbps, on = ticked by default):

| Quality | Coding   | Slides   | Camera    | High quality |
| ------- | -------- | -------- | --------- | ------------ |
| 2160p   | off 9000 | off 4500 | off 14000 | off 16000    |
| 1440p   | off 5000 | off 2500 | off 8000  | on 10000     |
| 1080p   | on 2700  | on 1400  | on 4500   | on 6000      |
| 720p    | on 1400  | on 700   | on 2400   | on 3000      |
| 480p    | off 700  | off 350  | on 1200   | off 1500     |
| 360p    | on 500   | on 250   | on 800    | on 1000      |
| 240p    | off 250  | off 120  | on 400    | off 500      |
| 144p    | off 100  | off 60   | off 150   | off 200      |

Ladder rules: at least one rung; never upscale (taller rungs are `not_applicable`; if all are taller, one rendition at source height); maxrate = 1.15 × bitrate, bufsize = 2 × bitrate unless overridden.

**When learners can play** (setting `playableWhen`): `all_ready` (default) or `first_ready` (lowest rung encoded first; lesson playable; higher rungs added to master as they finish).

### Advanced options (typed; contract `transcodingEncoderSettingsSchema`)

| Option                                 | Values                            | Default          |
| -------------------------------------- | --------------------------------- | ---------------- |
| videoCodec                             | h264, hevc, av1                   | h264             |
| rateControl                            | capped_crf, vbr, cbr              | capped_crf       |
| crf                                    | 16–35                             | 23               |
| preset                                 | ultrafast…veryslow                | veryfast         |
| tune                                   | none, film, animation, stillimage | from profile     |
| twoPass                                | bool (vbr only)                   | false            |
| fpsCap                                 | null (source) or 10/15/24/30/60   | from profile     |
| keyframeIntervalSeconds                | 1–10                              | = segment length |
| segmentSeconds                         | 2, 4, 6                           | 2                |
| segmentFormat                          | fmp4 (CMAF), ts                   | fmp4             |
| pixelFormat                            | yuv420p, yuv420p10le              | yuv420p          |
| audioCodec                             | aac, opus                         | aac              |
| audioChannels                          | mono, stereo, source              | profile          |
| loudnessNormalize                      | bool (EBU R128, −16 LUFS)         | true             |
| deinterlace                            | auto, off                         | auto             |
| hwaccel                                | none, nvenc, qsv, vaapi           | none             |
| requiredTag                            | string or null                    | null             |
| thumbnails / storyboardIntervalSeconds | bool / seconds                    | true / 10        |
| maxDurationMinutes / maxSourceHeight   | int                               | 360 / 2160       |
| extraArgs                              | string[] (admin, Advanced only)   | []               |

## Where the profile is set

Site only (Settings → Video processing). Changing it affects new uploads only. "Re-process" on a ready video re-encodes with the current site profile via safe replacement, always as `all_ready` whatever the site's `playableWhen`, so learners keep the full current output until the new one is complete. A failed or cancelled re-process leaves it playing, and attaching that video to a lesson later queues nothing.

## Lesson flow

1. Staff attach a video to a Video lesson (no profile choice).
2. Upload via presigned URL (unchanged). 3. `upload-complete` probes.
3. `queueTranscodeJob(mediaId)` reads the site profile, computes the applicable ladder from the probed height, stores `profile_snapshot` on the job.
4. Worker claims, encodes, uploads, writes `video_renditions` + progress.
5. SSE progress shows stage/percent/renditions.
6. Ready per `playableWhen`; `video_outputs` row points at the master; media `ready`.
7. Failure after `max_attempts`: media `failed` with `error_code`; Retry.

Same queue call for YouTube import, home hero video, manifest CLI, re-process.

After publishing, the API sweeper syncs lesson chapters for every finished job that published an output (also a `first_ready` job that later failed or was cancelled). `media.video.ready` is emitted only for the video's first publication, not on re-process.

## Output format: HLS and DASH with CMAF

With `segmentFormat: fmp4` (the default in every built-in profile) the worker writes **CMAF**: the Common Media Application Format, fragmented MP4 in which each track (one video quality, or one audio bitrate) is stored on its own, and both the HLS playlists and a DASH manifest point at those tracks.

**What the worker writes** for one attempt, under `<vis>/transcoded/<mediaId>/j-<jobId>/a<attempt><claim time in ms>/`:

```
master.m3u8              # HLS: lists the qualities and the audio tracks
manifest.mpd             # DASH: the same init and segment files
1080p/ 720p/ 360p/ ...   # video only: init_<i>.mp4 + segment_00000.m4s ...
audio-128k/ audio-64k/   # audio only: one folder per distinct audio bitrate
```

```
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_a128",NAME="audio_0",DEFAULT=YES,CHANNELS="2",URI="audio-128k/index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="group_a64",NAME="audio_1",DEFAULT=YES,CHANNELS="2",URI="audio-64k/index.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=...,RESOLUTION=1920x1080,CODECS="avc1.640029,mp4a.40.2",AUDIO="group_a128"
1080p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=...,RESOLUTION=426x240,CODECS="avc1.640029,mp4a.40.2",AUDIO="group_a64"
240p/index.m3u8
```

**Rules**

- Segments are marked CMAF (`-hls_segment_options movflags=+cmaf`; brands `iso6 cmfc`).
- Each quality is a video-only track. The audio is encoded **once per distinct audio bitrate** in the ladder, into its own track (`audio-<bitrate>k/`, group `a<bitrate>`), and every quality with that bitrate points at it. Camera, for example, makes two audio tracks (128k for 1080p–360p, 64k for 240p) instead of a copy in each of five qualities. Coding / screen makes one (64k mono).
- One FFmpeg run still makes every quality: one decode, one filter graph, one audio encode per bitrate (`split` for video, `asplit` for audio).
- `playableWhen: first_ready` runs FFmpeg twice. The second run names its audio apart (`audio-<bitrate>k-r2/`, group `a<bitrate>r2`), so audio that learners may already be playing is never written over. Merging the two masters keeps every `#EXT-X-MEDIA` line (before the variants that point at them), and publishing verifies every listed playlist, audio included, is in storage.
- `segmentFormat: ts` is not CMAF: MPEG-TS segments keep the audio inside every quality, as before. HEVC and AV1 always use fMP4.
- Audio lessons (`kind=audio`) are already audio-only fMP4 HLS, one rendition per bitrate.

**DASH manifest.** After each upload of the master playlist the worker writes `manifest.mpd` beside it. It is made from the HLS output (segment lengths from each track's playlist; codec strings, timescale, size and channels from its init segment), so nothing is encoded or stored twice.

- One static period with one video and one audio AdaptationSet; `SegmentTemplate` with a `SegmentTimeline`. Audio lessons have the audio set only. H.264, HEVC and AV1 video; AAC and Opus audio.
- DASH cannot tie a quality to an audio bitrate as HLS audio groups do: the player's ABR may pair any quality with any listed bitrate.
- `first_ready`: the second publish rewrites the MPD with every quality. Audio the second run encoded again with the same settings (`audio-<bitrate>k-r2/`) is left out; the first run's track is listed.
- The stored manifest path stays the HLS master, marked `master.m3u8?v=<job>-<n>&dash=1` when its folder also holds an MPD. Cleanup, re-process, retry and course deletion work on the folder, so they cover the MPD. A failed upload of the MPD fails the attempt like a failed master upload. Output the builder cannot read is published as HLS only, with a warning.
- `segmentFormat: ts` gets no MPD.

**Playback.** The web player (Shaka Player) plays audio groups: it fetches the chosen quality's video track and its group's audio track and switches both together. The player's audio-track menu stays hidden because each quality has a single audio track. Native HLS players (Safari) support audio groups as well; only Shaka in Chrome was tested.

A browser with Media Source Extensions (`MediaSource` or `ManagedMediaSource`) asks the lesson's playback bootstrap with `dash=1` and gets the MPD as `manifestUrl` (and inlined); without it, or when the video has no MPD (older videos, TS profiles), it gets HLS. An audio lesson's media link carries `hls.dashManifestUrl` beside `hls.manifestUrl`. The MPD is in the master's folder, so the same CDN token covers it and its segments. The course trailer, the home page video and workshop recordings still play HLS.

**Why.** Audio is encoded and stored once per bitrate instead of once per quality (less CPU and storage; a few hundred KB for a short clip instead of one copy per quality), and the segments follow the format other packagers and players expect, which is what lets HLS and DASH share them. DRM is not part of this.

**Existing videos** keep the layout they were encoded with (audio inside each quality) until they are re-processed; both layouts play.

**FFmpeg.** Needs `-hls_segment_options` and the mp4 `cmaf` flag; tested with FFmpeg 8.1.

## Audio lessons and image variants

- Audio: attaching audio to an Audio lesson queues a `video_jobs` row with `kind=audio`. Output: audio-only HLS (fMP4, AAC by default or Opus at 48 kHz per `audio.codec`) at `audio.bitratesKbps` (default [64, 128]), loudness normalised (default on), channels mono/stereo. No profiles.
- Images: today images are ready on upload and the CDN Worker makes sizes on demand; `image_jobs` exists but nothing processes it. With the media worker, upload-complete also queues an `image_jobs` row; the worker writes WebP variants at `images.variantWidths` and records them in `media_assets.metadata.variants`. The image stays `ready` at upload.
- Chapter frames: when a ready video's lesson gets chapter timestamps (an edit, or the sweeper syncing chapters after a publish), the dispatcher queues one `chapter_thumbnail_jobs` row per video; a later request while it is queued or running adds its seconds (and bumps `revision`, so a running worker goes round again). The worker writes `public/chapter-thumbnails/<media>/<second>.webp`, 480 wide in square pixels, as the MediaConvert capture does, and moves the seconds to `captured_times`; the API sweeper records them on the chapters through `completeThumbnailCapture`. Leases, retries, release on shutdown and the scratch check work as for video jobs; the row goes with its media, and deleting a course's media removes the folder.

## Data model

| Table                       | Change                                                                                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transcoding_profiles`      | new: id, name, kind (builtin/advanced), base, ladder jsonb, encoder jsonb, extra_args text[], is_hidden, created_by, timestamps. Built-ins seeded with fixed ids. |
| `video_jobs`                | add kind, profile_id, profile_snapshot jsonb, lease_expires_at, heartbeat_at, stage, error_code, required_tag                                                     |
| `video_renditions`          | new: job_id, quality, status, playlist_path, bitrate_kbps, width, height, error_code, completed_at                                                                |
| `image_jobs`                | add worker_id, lease_expires_at, max_attempts                                                                                                                     |
| `chapter_thumbnail_jobs`    | new: media_id (unique), source_key, source_size, times, captured_times, revision, status, attempts, max_attempts, worker_id, lease_expires_at, started_at         |
| `media_workers`             | new: id, name, version, ffmpeg_version, encoders, hwaccel, tags, concurrency, running_jobs, started_at, last_seen_at                                              |
| `media_processing_settings` | new single row: settings jsonb (`mediaProcessingSettingsSchema`)                                                                                                  |

## Routes (staff, MFA; admin for writes)

| Route                                          | Purpose                                           |
| ---------------------------------------------- | ------------------------------------------------- |
| `GET /admin/media-processing/settings` / `PUT` | site profile, playableWhen, audio, images         |
| `GET /admin/transcoding-profiles`              | list                                              |
| `POST /admin/transcoding-profiles`             | create Advanced (from `fromProfileId`)            |
| `PATCH /admin/transcoding-profiles/:id`        | edit; built-ins: only `isHidden` and ticked rungs |
| `DELETE /admin/transcoding-profiles/:id`       | Advanced, not the site profile                    |
| `POST /admin/transcoding-profiles/preview`     | FFmpeg args + renditions for a source height      |
| `GET /admin/media-workers`                     | workers + queue counts                            |
| `POST /media/:id/transcode`                    | re-process with site profile                      |

## Security

- Extra FFmpeg args: admin-only, Advanced-only, ignored unless `MEDIA_WORKER_ALLOW_RAW_ARGS=true`; recorded in job log.
- FFmpeg runs on local temp files with `-protocol_whitelist file,pipe`.
- `scripts/media-worker-role.sql` creates `veolms_media_worker` with access only to the tables it needs.
- An FFmpeg run that writes no new frame for 15 minutes is killed (`timeout`); a hard ceiling of 100 × the source duration, at least 24 h, backs it up. Free-disk check, temp dir removed after each attempt; ffprobe validation (`no_video_stream`).
- `twoPass` runs FFmpeg twice for VBR on the software encoders. 10-bit H.264 is always encoded in software (GPU H.264 encoders take 8-bit only).
- With `thumbnails` on, the worker also writes seek previews under `<manifest folder>/storyboard/`: 10 x 10 JPEG sheets of 160 px pictures, one every `storyboardIntervalSeconds`, and an `index.json` naming the output. With `first_ready` they arrive with the last quality.
- SVT-AV1 takes `maxrate` only with CRF, so AV1 with `vbr` or `cbr` is given the target bitrate alone.
- Permanently deleting a course also deletes its media's published outputs (audio included) and every worker job folder, published or not.

## Tests

- Unit: contracts schemas; command builder (no upscaling, ladder rules, codecs, CMAF: audio once per bitrate, later-run audio named apart, TS keeps audio per quality); master merge keeps audio tracks; lease fencing.
- Flow (Docker Postgres): two workers never claim one job; expired lease reclaimed; max_attempts → failed; snapshot unaffected by later edit; lesson attach queues with site profile.
- No frontend unit tests (repo rule).
