/**
 * What email and WhatsApp marketing have in common: people with an address,
 * some of whom can't be written to. A person is a student (`user_id`), or
 * someone from a saved list (`person_id`), or a student found in a list
 * (both).
 */
import { scopeRowCondition } from "@veolms/api-core";
import type { MarketingLeftOutReason } from "@veolms/contracts";
import type { DatabaseExecutor } from "@veolms/database";
import { sql, type RawBuilder, type SqlBool } from "kysely";

import { containsPattern } from "../../lib/like-pattern.ts";

export interface MarketingChannel {
  recipients: "marketing_email_recipients" | "whatsapp_campaign_recipients";
  messages: "marketing_emails" | "whatsapp_campaigns";
  /** The recipient's message. */
  messageId: "email_id" | "campaign_id";
  /** Email has no replies. */
  repliedAt: "replied_at" | null;
  /** The address: the same column of users, list people and recipients. */
  contact: "email" | "phone_no";
  /**
   * Joined in `withReach` to find `leftOut`: `p` is the person, `u` their
   * account if any, `c.contact` their address.
   */
  facts: RawBuilder<unknown>;
  /** Why they can't be written to, or null. */
  leftOut: RawBuilder<unknown>;
}

export interface ReachedPerson {
  user_id: string | null;
  person_id: string | null;
  name: string;
  username: string | null;
  contact: string | null;
  left_out: MarketingLeftOutReason | null;
}

/**
 * `people` selects at least `(user_id, person_id, person_name, address)`;
 * this adds the columns of `ReachedPerson` to it. The address is the
 * account's own, or the given one without an account.
 */
export const withReach = (
  channel: MarketingChannel,
  people: RawBuilder<unknown>,
): RawBuilder<ReachedPerson> => sql`
  select p.*, coalesce(u.display_name, p.person_name, '') as name, u.username,
    c.contact, ${channel.leftOut} as left_out
  from (${people}) p
  left join users u on u.id = p.user_id and u.is_deleted = false
    and ${scopeRowCondition("u")}
  cross join lateral (
    select coalesce(u.${sql.ref(channel.contact)}, p.address) as contact
  ) c
  ${channel.facts}
  -- A closed account is written to on no list either.
  where not exists (
    select 1 from users closed
    where closed.${sql.ref(channel.contact)} = c.contact and closed.is_deleted
  )
`;

/** Rows about to be sent to, looked at again: a queue may be days old. */
export async function reachNow(
  database: DatabaseExecutor,
  channel: MarketingChannel,
  rows: readonly {
    id: string;
    user_id: string | null;
    person_id: string | null;
    person_name: string | null;
    address: string;
  }[],
): Promise<Map<string, ReachedPerson & { removed: boolean }>> {
  if (!rows.length) return new Map();
  const column = (key: keyof (typeof rows)[number]) =>
    sql.val(rows.map((row) => row[key]));
  const result = await sql<ReachedPerson & { id: string; removed: boolean }>`
    ${withReach(
      channel,
      sql`
        select e.id, e.user_id, l.id as person_id, e.person_name, e.address,
          e.user_id is null and l.id is null as removed
        from unnest(${column("id")}::uuid[], ${column("user_id")}::uuid[],
          ${column("person_id")}::uuid[], ${column("person_name")}::text[],
          ${column("address")}::text[]
        ) as e(id, user_id, person_id, person_name, address)
        -- Taken off their list since: nobody agreed for them any more.
        left join marketing_list_people l on l.id = e.person_id
      `,
    )}
  `.execute(database);
  return new Map(result.rows.map((row) => [row.id, row]));
}

/** Finds a person by name, username, address or number. */
export function personMatches(
  search: string | undefined,
  columns: { name: string; username?: string; contact: string },
): RawBuilder<SqlBool> {
  if (!search) return sql`true`;
  const pattern = containsPattern(search);
  // A number may be typed with spaces or without its country code.
  const digits = /^[\d\s()+-]+$/u.test(search)
    ? search.replace(/\D/gu, "")
    : "";
  const parts = [
    sql`${sql.ref(columns.name)} ilike ${pattern}`,
    sql`${sql.ref(columns.contact)} ilike ${pattern}`,
    ...(columns.username
      ? [sql`${sql.ref(columns.username)} ilike ${pattern}`]
      : []),
    ...(digits.length >= 4
      ? [sql`${sql.ref(columns.contact)} like ${`%${digits}%`}`]
      : []),
  ];
  return sql`(${sql.join(parts, sql` or `)})`;
}
