import { sql, type Kysely } from "kysely";

/**
 * A learner's personal note may be written in the notes editor: `doc` holds
 * its document (the lesson-notes JSON tree), and `content` and `plain_text`
 * keep its Markdown digest and its words, so search, feeds and @mentions
 * read it as they read any other note. Null for a note written in Markdown,
 * as every note before this one was; those rows are never rewritten.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`alter table learning_notes add column if not exists doc jsonb`.execute(
    database,
  );
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table learning_notes drop column if exists doc`.execute(
    database,
  );
}
