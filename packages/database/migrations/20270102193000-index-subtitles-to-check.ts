import { sql, type Kysely } from "kysely";

/**
 * The lesson search asks for the next subtitle file to look at every minute,
 * and again after each file (claimSubtitle in lesson-search.repository.ts).
 * Without these it read all of lesson_subtitles each time: about 0.1 s with
 * 100,000 tracks. The first index holds only the tracks with a file that was
 * not looked at yet, so it is nearly empty once those were read.
 *
 * Plain `create index`, not `concurrently`: the migrator runs all pending
 * migrations in one transaction. Writes to lesson_subtitles wait until it
 * commits; reads do so only when 20270101230000 (which adds columns to the
 * table) runs in the same go. Building both took about 0.2 s with 100,000
 * tracks, 0.7 s with 300,000.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create index if not exists lesson_subtitles_new_file_idx
      on lesson_subtitles (created_at, id)
      where storage_key is distinct from search_checked_key
  `.execute(database);
  await sql`
    create index if not exists lesson_subtitles_search_check_at_idx
      on lesson_subtitles (search_check_at)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists lesson_subtitles_search_check_at_idx`.execute(
    database,
  );
  await sql`drop index if exists lesson_subtitles_new_file_idx`.execute(
    database,
  );
}
