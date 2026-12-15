import { sql } from "kysely";
import type { DatabaseExecutor } from "./schema.ts";

/** Sorted, distinct whole seconds (the `times` columns hold no repeats). */
const mergedTimes = (a: unknown, b: unknown) =>
  sql`array(select distinct t from unnest(${a} || ${b}) as t order by t)`;

/**
 * Asks the built-in media worker for one frame per chapter start of a video.
 * A video has one job: a request while it is queued adds its seconds to it,
 * and while it is running adds them too and bumps `revision`, so the worker
 * captures the new seconds before it calls the job done. A finished or
 * failed job is queued again with just the new seconds, and fresh attempts.
 * Frames already written but not yet recorded (`captured_times`) are kept.
 */
export async function enqueueChapterThumbnailJob(
  db: DatabaseExecutor,
  values: { mediaId: string; sourceKey: string; times: readonly number[] },
): Promise<void> {
  const times = [
    ...new Set(values.times.filter((t) => Number.isInteger(t) && t >= 0)),
  ].sort((a, b) => a - b);
  if (times.length === 0) return;
  const running = sql`chapter_thumbnail_jobs.status = 'processing'`;
  await sql`
    insert into chapter_thumbnail_jobs
      (id, media_id, source_key, source_size, times, status, attempts,
       revision, created_at, updated_at)
    values (
      ${crypto.randomUUID()}::uuid,
      ${values.mediaId}::uuid,
      ${values.sourceKey},
      coalesce(
        (select size_bytes from media_assets where id = ${values.mediaId}::uuid),
        0
      ),
      ${times}::integer[],
      'queued', 0, 1, now(), now()
    )
    on conflict (media_id) do update set
      source_key = excluded.source_key,
      source_size = excluded.source_size,
      times = case
        when chapter_thumbnail_jobs.status in ('queued', 'processing')
          then ${mergedTimes(sql`chapter_thumbnail_jobs.times`, sql`excluded.times`)}
        else excluded.times
      end,
      revision = chapter_thumbnail_jobs.revision + 1,
      -- A running job stays its worker's (its fence must still hold).
      status = case when ${running} then 'processing' else 'queued' end,
      attempts = case when ${running} then chapter_thumbnail_jobs.attempts else 0 end,
      worker_id = case when ${running} then chapter_thumbnail_jobs.worker_id end,
      lease_expires_at = case when ${running} then chapter_thumbnail_jobs.lease_expires_at end,
      started_at = case when ${running} then chapter_thumbnail_jobs.started_at end,
      error_message = case when ${running} then chapter_thumbnail_jobs.error_message end,
      completed_at = null,
      updated_at = now()
  `.execute(db);
}
