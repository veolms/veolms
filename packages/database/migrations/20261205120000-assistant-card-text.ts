import { sql, type Kysely } from "kysely";

/**
 * `assistant_cards.text`: the reply the assistant is writing for a request,
 * streamed into the card as it comes (a chat reply, as on Claude.ai).
 * Null for older cards, which show their steps only.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table assistant_cards add column if not exists text text
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table assistant_cards drop column if exists text
  `.execute(database);
}
