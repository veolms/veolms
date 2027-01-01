import { sql, type Kysely } from "kysely";
import { SUPPORTED_COUNTRIES } from "@veolms/contracts/auth/phone-countries";

/**
 * Adds `orders.country` (uppercase ISO 3166-1 alpha-2, or null when unknown)
 * so checkout persists where each order came from and the Orders screen can
 * filter and report by country.
 *
 * Existing orders without a recorded country are backfilled on a best-effort
 * basis from:
 * 1. The buyer's nearest `sessions.location_country` (Cloudflare country header).
 * 2. The buyer's E.164 mobile country prefix (`users.phone_no`).
 * 3. `INR` currency defaulting to `"IN"` (domestic rupee pricing).
 */
function buildPhoneCountryCaseSql(): string {
  const seenDialDigits = new Set<string>();
  const entries = SUPPORTED_COUNTRIES.map((country) => ({
    id: country.id.toUpperCase(),
    digits: country.dialCode.replace(/\D/g, ""),
  }))
    .filter(
      (entry) =>
        /^[A-Z]{2}$/.test(entry.id) &&
        entry.id !== "XX" &&
        /^[0-9]+$/.test(entry.digits),
    )
    .sort((left, right) => right.digits.length - left.digits.length);

  const branches: string[] = [];
  for (const entry of entries) {
    // First country in SUPPORTED_COUNTRIES wins for shared codes (+1 -> US, +7 -> RU),
    // matching findCountryByPhoneNumber while checking longer codes (+1809 -> DO) first.
    if (seenDialDigits.has(entry.digits)) continue;
    seenDialDigits.add(entry.digits);
    branches.push(`when digits like '${entry.digits}%' then '${entry.id}'`);
  }

  return `case ${branches.join(" ")} else null end`;
}

export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table orders add column if not exists country text
  `.execute(database);

  await sql`
    create index if not exists orders_country_created_at_idx
      on orders (country, created_at desc)
  `.execute(database);

  const phoneCountryCase = sql.raw(buildPhoneCountryCaseSql());

  await sql`
    with backfilled as (
      select
        o.id,
        coalesce(
          (
            select s.location_country
            from sessions s
            where s.user_id = o.user_id
              and s.location_country is not null
              and s.location_country ~ '^[A-Z]{2}$'
              and s.location_country <> 'XX'
            order by
              case when s.created_at <= o.created_at then 0 else 1 end,
              abs(extract(epoch from (o.created_at - s.created_at)))
            limit 1
          ),
          (
            select ${phoneCountryCase}
            from (
              select
                u.phone_no,
                regexp_replace(coalesce(u.phone_no, ''), '[^0-9]', '', 'g') as digits
              from users u
              where u.id = o.user_id
            ) phone
            where phone.phone_no like '+%'
              and phone.digits <> ''
          ),
          case when upper(o.currency) = 'INR' then 'IN' else null end
        ) as resolved_country
      from orders o
      where o.country is null
    )
    update orders o
    set country = b.resolved_country
    from backfilled b
    where o.id = b.id
      and b.resolved_country is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    drop index if exists orders_country_created_at_idx
  `.execute(database);
  await sql`
    alter table orders drop column if exists country
  `.execute(database);
}
