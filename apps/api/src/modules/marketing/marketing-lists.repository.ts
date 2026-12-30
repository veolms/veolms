import type { MarketingListsQuery } from "@veolms/contracts";
import { scopeRowCondition } from "@veolms/api-core";
import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";

import { exactCursorTimestamp } from "../../lib/keyset.ts";
import { containsPattern } from "../../lib/like-pattern.ts";
import { personMatches } from "./marketing-channel.ts";
import type { CleanPerson } from "./marketing-list-rows.ts";
import { markerOf } from "./marketing-optout-markers.ts";

const lists = (database: DatabaseExecutor) =>
  database.selectFrom("marketing_lists as l").select((eb) => {
    const people = eb
      .selectFrom("marketing_list_people as p")
      .whereRef("p.list_id", "=", "l.id");
    return [
      "l.id",
      "l.name",
      "l.source",
      "l.created_at",
      people.select((of) => of.fn.countAll<string>().as("n")).as("people"),
      people
        .select((of) => of.fn.count<string>("p.email").as("n"))
        .as("with_email"),
      people
        .select((of) => of.fn.count<string>("p.phone_no").as("n"))
        .as("with_phone"),
    ];
  });

export type ListRow = Awaited<ReturnType<typeof listLists>>[number];

/** Newest first; one more than asked for shows there are more. */
export async function listLists(
  database: DatabaseExecutor,
  query: MarketingListsQuery,
  after: { at: Date; id: string } | null,
) {
  let statement = lists(database)
    .orderBy("l.created_at", "desc")
    .orderBy("l.id", "desc")
    .limit(query.limit + 1);
  if (query.search) {
    statement = statement.where(
      "l.name",
      "ilike",
      containsPattern(query.search),
    );
  }
  if (after) {
    const at = exactCursorTimestamp(
      ["marketing_lists"],
      "created_at",
      after.id,
      after.at,
    );
    statement = statement.where((eb) =>
      eb.or([
        eb("l.created_at", "<", at),
        eb.and([eb("l.created_at", "=", at), eb("l.id", "<", after.id)]),
      ]),
    );
  }
  return await statement.execute();
}

export function findList(database: DatabaseExecutor, id: string) {
  return lists(database).where("l.id", "=", id).executeTakeFirst();
}

export async function insertList(
  database: DatabaseExecutor,
  values: {
    name: string;
    source: "csv" | "json" | "manual";
    confirmedBy: string | null;
  },
): Promise<string> {
  const row = await database
    .insertInto("marketing_lists")
    .values({
      name: values.name,
      source: values.source,
      consent_confirmed_by: values.confirmedBy,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return row.id;
}

/** Who said so last, for the people just added. */
export async function noteConsent(
  database: DatabaseExecutor,
  id: string,
  confirmedBy: string | null,
): Promise<void> {
  await database
    .updateTable("marketing_lists")
    .set({
      consent_confirmed_by: confirmedBy,
      consent_confirmed_at: new Date(),
    })
    .where("id", "=", id)
    .execute();
}

export async function renameList(
  database: DatabaseExecutor,
  id: string,
  name: string,
): Promise<void> {
  await database
    .updateTable("marketing_lists")
    .set({ name })
    .where("id", "=", id)
    .execute();
}

export async function deleteList(
  database: DatabaseExecutor,
  id: string,
): Promise<boolean> {
  const row = await database
    .deleteFrom("marketing_lists")
    .where("id", "=", id)
    .returning("id")
    .executeTakeFirst();
  return Boolean(row);
}

/** Holds the list while people are added, so nobody gets in twice. */
export async function lockList(
  database: DatabaseExecutor,
  id: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("marketing_lists")
    .select("id")
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
  return Boolean(row);
}

export async function listContacts(
  database: DatabaseExecutor,
  listId: string,
): Promise<string[]> {
  const rows = await database
    .selectFrom("marketing_list_people")
    .select(["email", "phone_no"])
    .where("list_id", "=", listId)
    .execute();
  return rows
    .flatMap((row) => [row.email, row.phone_no])
    .filter((contact) => contact !== null);
}

export async function insertPeople(
  database: DatabaseExecutor,
  listId: string,
  people: readonly CleanPerson[],
): Promise<void> {
  if (!people.length) return;
  await sql`
    insert into marketing_list_people (list_id, name, email, phone_no)
    select ${listId}::uuid, e.name, e.email, e.phone_no
    from unnest(
      ${sql.val(people.map((person) => person.name))}::text[],
      ${sql.val(people.map((person) => person.email))}::text[],
      ${sql.val(people.map((person) => person.phoneNo))}::text[]
    ) as e(name, email, phone_no)
  `.execute(database);
}

export async function listPeople(
  database: DatabaseExecutor,
  listId: string,
  query: { search?: string | undefined; limit: number },
  afterId: string | null,
) {
  let statement = database
    .selectFrom("marketing_list_people as p")
    .select(["p.id", "p.name", "p.email", "p.phone_no"])
    .where("p.list_id", "=", listId)
    .orderBy("p.id")
    .limit(query.limit + 1);
  const { search } = query;
  if (search) {
    statement = statement.where((eb) =>
      eb.or([
        personMatches(search, { name: "p.name", contact: "p.email" }),
        personMatches(search, { name: "p.name", contact: "p.phone_no" }),
      ]),
    );
  }
  if (afterId) statement = statement.where("p.id", ">", afterId);
  return await statement.execute();
}

export async function deletePerson(
  database: DatabaseExecutor,
  listId: string,
  personId: string,
): Promise<boolean> {
  const row = await database
    .deleteFrom("marketing_list_people")
    .where("list_id", "=", listId)
    .where("id", "=", personId)
    .returning("id")
    .executeTakeFirst();
  return Boolean(row);
}

/** What we know about these addresses and numbers already. */
export async function knownContacts(
  database: DatabaseExecutor,
  people: readonly CleanPerson[],
) {
  const result = await sql<{
    index: number;
    student: boolean;
    bounced: boolean;
    unsubscribed: boolean;
    stopped: boolean;
  }>`
    select e.index, u.id is not null or v.id is not null as student,
      s.email is not null as bounced,
      not coalesce(pref.enabled, o.email is null and m.email_hash is null)
        as unsubscribed,
      k.marketing_opted_out_at is not null as stopped
    from unnest(
      ${sql.val(people.map((person) => person.index))}::int[],
      ${sql.val(people.map((person) => person.email))}::text[],
      ${sql.val(people.map((person) => person.phoneNo))}::text[]
    ) as e(index, email, phone_no)
    left join users u on lower(u.email) = e.email and u.is_deleted = false
      and ${scopeRowCondition("u")}
    left join users v on v.phone_no = e.phone_no and v.is_deleted = false
      and ${scopeRowCondition("v")}
    left join email_suppressions s on s.email = e.email
    left join marketing_email_optouts o on o.email = e.email
    left join marketing_optout_markers m on m.email_hash = ${markerOf(sql`e.email`)}
    left join notification_preferences pref on pref.user_id = u.id
      and pref.notification_type = 'marketing.email' and pref.channel = 'email'
    left join whatsapp_contacts k on k.phone_no = e.phone_no
      and (k.marketing_opted_in_at is null
        or k.marketing_opted_out_at >= k.marketing_opted_in_at)
  `.execute(database);
  return result.rows;
}
