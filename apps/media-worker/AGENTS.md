# Media worker agent instructions

`apps/media-worker` is the built-in FFmpeg worker (spec:
`docs/media-worker-prd.md`). It claims `video_jobs` (video and audio) and
`image_jobs` rows from Postgres and writes HLS / WebP output to storage.

- Depend only on packages (`@veolms/contracts`, `@veolms/database`,
  `@veolms/storage`, `@veolms/media-tools`). Never import from `apps/api`:
  the worker runs on machines without the API's code or `.env`.
- Its environment is its own small schema (`src/config.ts`); do not pull in
  `@veolms/config`, which needs the full API configuration.
- Every write to a claimed job is fenced on `id + worker_id + attempts`
  (`src/repository.ts`). Keep it that way: a worker that lost its lease must
  not overwrite a newer attempt.
- Output goes under `<output_prefix>/a<attempt>/`; a media is marked ready
  only after the master and every rendition playlist are in storage. A ready
  media is never set to failed, and audio media status is never changed.
- FFmpeg arguments come from the pure builders in `@veolms/media-tools`
  (`buildVideoEncodePlan`, `buildAudioEncodePlan`); change them there, with
  their tests.
- Pure logic (config, progress parsing, fencing, keys, planning) has
  `node --test` unit tests in `src/*.test.ts`: `pnpm --filter
@veolms/media-worker test`. Node strips types: no enums or constructor
  parameter properties.
