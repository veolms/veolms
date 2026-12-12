# VeoLMS media worker

Turns uploaded lesson videos into HLS with FFmpeg, makes audio lessons'
audio-only HLS and pre-sizes images (WebP variants), without AWS
MediaConvert. Postgres is the only queue: the API writes a job row and sends
`NOTIFY veolms_media_jobs`; any running worker claims it. Spec:
[`docs/media-worker-prd.md`](../../docs/media-worker-prd.md).

Enable it on the API with `VIDEO_DISPATCH_STRATEGY=worker`, then run at least
one worker in either mode.

## Mode A: same VPS as the API (pm2)

FFmpeg on the VPS (`apt install ffmpeg`; when missing the worker downloads a
static build into `~/.veolms/bin`). The worker reads the same `.env` as the
API. It has its own pm2 file, `media-worker.config.cjs`, so the API's
`ecosystem.config.cjs` neither starts nor reloads it:

```bash
pm2 start media-worker.config.cjs && pm2 save
# after a deploy (running jobs drain, then are given back):
pm2 restart media-worker.config.cjs --update-env
```

Keep `MEDIA_WORKER_CONCURRENCY=1` and the default `MEDIA_WORKER_NICE=10` so
encoding does not starve the API. Locally: `pnpm media-worker:dev`.

## Mode B: another machine

Needs outbound access to the database and storage only (no inbound ports).

1. Create the restricted database role once, as the database owner:

   ```bash
   psql "$DATABASE_URL" -v password='a-long-random-password' \
     -f scripts/media-worker-role.sql
   ```

   It may claim and update media jobs, write renditions, outputs and its own
   `media_workers` row, read the processing settings and profiles, and change
   only `status, duration_seconds, width, height, metadata, updated_at` of
   `media_assets`. Nothing else.

2. Write `worker.env`:

   ```env
   DATABASE_URL=postgres://veolms_media_worker:<password>@db.example.com:5432/veolms
   STORAGE_ENDPOINT=https://<account>.r2.cloudflarestorage.com
   STORAGE_REGION=auto
   STORAGE_BUCKET=veolms
   STORAGE_ACCESS_KEY_ID=...
   STORAGE_SECRET_ACCESS_KEY=...
   MEDIA_WORKER_NAME=encoder-1
   MEDIA_WORKER_CONCURRENCY=2
   ```

   With MinIO, RustFS or another self-hosted S3 server add
   `STORAGE_FORCE_PATH_STYLE=true`, as the API has it.

3. Run it with Docker (build from the repository root):

   ```bash
   docker build -f apps/media-worker/Dockerfile -t veolms/media-worker .
   docker run -d --restart unless-stopped --env-file worker.env \
     --stop-timeout 90 -v /var/lib/veolms-scratch:/scratch veolms/media-worker
   ```

   or from a checkout with Node 24 and pnpm: `pnpm install` then
   `pnpm --filter @veolms/media-worker start` (reads `../../.env`).

## Configuration

| Env                                                                                                                                      | Default    | Meaning                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                                                                           | required   | Same database as the API.                                                                                                                |
| `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY`, `STORAGE_FORCE_PATH_STYLE` | as the API | Same bucket as the API.                                                                                                                  |
| `MEDIA_WORKER_CONCURRENCY`                                                                                                               | 1          | Jobs at once.                                                                                                                            |
| `MEDIA_WORKER_THREADS`                                                                                                                   | 0 (auto)   | FFmpeg `-threads` per job.                                                                                                               |
| `MEDIA_WORKER_NICE`                                                                                                                      | 10         | OS priority of FFmpeg (`nice -n`, Linux).                                                                                                |
| `MEDIA_WORKER_HWACCEL`                                                                                                                   | `none`     | `none`, `nvenc`, `qsv`, `vaapi`: the hardware this worker has. A profile asking for hardware the worker lacks is encoded in software.    |
| `MEDIA_WORKER_TAGS`                                                                                                                      | empty      | Comma list; a profile's `requiredTag` sends its jobs only to workers with that tag.                                                      |
| `MEDIA_WORKER_TMP_DIR`                                                                                                                   | OS temp    | Scratch space. A video job is only taken when about 3× its size (+512 MB) is free; the worker warns about queued jobs it skips for this. |
| `MEDIA_WORKER_NAME`                                                                                                                      | hostname   | Shown in the staff worker list.                                                                                                          |
| `MEDIA_WORKER_POLL_SECONDS`                                                                                                              | 5          | Poll interval besides LISTEN.                                                                                                            |
| `MEDIA_WORKER_DRAIN_SECONDS`                                                                                                             | 60         | Grace on SIGTERM before running jobs are given back.                                                                                     |
| `MEDIA_WORKER_ALLOW_RAW_ARGS`                                                                                                            | false      | Honour Advanced profiles' extra FFmpeg arguments.                                                                                        |
| `MEDIA_WORKER_FFMPEG_PATH`                                                                                                               | auto       | A specific ffmpeg (ffprobe is looked for next to it).                                                                                    |

## What a job does

1. Claim the oldest queued job it may take (`FOR UPDATE SKIP LOCKED`), with a
   2-minute lease renewed every 10 s together with `progress_percent`,
   `stage` and `heartbeat_at`. Every write is fenced on the claiming attempt.
2. Download the source, `ffprobe` it, reject what the profile does not
   accept (`no_video_stream`, `source_too_long`, `source_too_large`).
3. Encode every applicable quality of the job's profile snapshot in one
   FFmpeg run (or the lowest first when the site's `playableWhen` is
   `first_ready`), upload to `<output_prefix>/a<attempt><claim time>/` (a
   new folder for every claim), verify every
   playlist in storage, then add a `video_outputs` row and mark the media
   ready. A poster goes to `public/thumbnails/<mediaId>/original.webp`.
4. An FFmpeg run that moves no frame for 15 minutes is killed (`timeout`);
   there is also a ceiling of 100 × the source duration, at least 24 hours.
5. On failure the job goes back to the queue while attempts remain, else it
   fails with an `error_code` (a media already playable stays ready).

Logs are JSON lines on stdout.
