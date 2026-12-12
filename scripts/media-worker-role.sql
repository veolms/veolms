-- Restricted database role for VeoLMS media workers on other machines
-- (docs/media-worker-prd.md, apps/media-worker/README.md).
--
-- Run as the database owner, after the migrations, choosing a password:
--   psql "$DATABASE_URL" -v password='a-long-random-password' \
--     -f scripts/media-worker-role.sql
-- Re-running it is safe: it updates the password and re-applies the grants.
-- The worker then connects with
--   DATABASE_URL=postgres://veolms_media_worker:<password>@<host>/<db>
--
-- The role can claim and update media jobs (video, image, chapter frames),
-- write renditions, outputs and its own heartbeat row, read the processing settings and profiles, and set
-- only a media asset's status, duration, size and metadata. It cannot read
-- users, sessions, payments or anything else.

\set ON_ERROR_STOP on

SELECT format('CREATE ROLE veolms_media_worker LOGIN PASSWORD %L', :'password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'veolms_media_worker')
\gexec

ALTER ROLE veolms_media_worker WITH LOGIN PASSWORD :'password';

SELECT format('GRANT CONNECT ON DATABASE %I TO veolms_media_worker', current_database())
\gexec
GRANT USAGE ON SCHEMA public TO veolms_media_worker;

-- Jobs: claim (select ... for update skip locked, update), progress, results.
GRANT SELECT, UPDATE ON TABLE video_jobs TO veolms_media_worker;
GRANT SELECT, UPDATE ON TABLE image_jobs TO veolms_media_worker;
-- Chapter frames: claim, lease, and hand the written seconds to the API
-- (which records them on the lesson chapters; the worker never reads those).
GRANT SELECT, UPDATE ON TABLE chapter_thumbnail_jobs TO veolms_media_worker;

-- Per-quality status and the published master playlist.
GRANT SELECT, INSERT, UPDATE ON TABLE video_renditions TO veolms_media_worker;
GRANT SELECT, INSERT, UPDATE ON TABLE video_outputs TO veolms_media_worker;

-- The worker's own heartbeat row (removed on a clean exit).
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE media_workers TO veolms_media_worker;

-- Read-only settings.
GRANT SELECT ON TABLE transcoding_profiles TO veolms_media_worker;
GRANT SELECT ON TABLE media_processing_settings TO veolms_media_worker;

-- Media assets: read, and change only these columns.
GRANT SELECT ON TABLE media_assets TO veolms_media_worker;
GRANT UPDATE (status, duration_seconds, width, height, metadata, updated_at)
  ON TABLE media_assets TO veolms_media_worker;
