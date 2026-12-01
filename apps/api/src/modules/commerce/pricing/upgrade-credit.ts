import { sql } from "kysely";
import { toMajorUnits, toMinorUnits } from "../shared/currency.ts";
import type { Executor } from "../shared/repository.types.ts";
import { SURPLUS_CAPTURE_ERROR_CODE } from "../payments/surplus-payment.ts";

/** The live courses an unlisted course opens (part of), for checkout. */
export async function listCoursesOpenedBy(
  database: Executor,
  unlistedCourseId: string,
) {
  return await database
    .selectFrom("course_links as cl")
    .innerJoin("courses as c", "c.id", "cl.linked_course_id")
    .select(["c.id", "c.title"])
    .where("cl.course_id", "=", unlistedCourseId)
    .where("c.deleted_at", "is", null)
    .execute();
}

/**
 * One paid purchase of a part, and what of its price counts toward the
 * whole course: what was paid for it, less any amount the buyer added of
 * their own will (a tip is not part of the price, so it buys no credit).
 */
export interface CreditSource {
  /** The order line of the part. */
  orderItemId: string;
  /** Minor units of `currency`. */
  amountMinor: number;
  currency: string;
}

/**
 * A course the learner holds only part of: an unlisted course they hold
 * links it with only some of its sections open (see "Partial access").
 * Buying the whole course is an upgrade, and what they paid for those
 * parts comes off its price.
 */
export interface PartialHolding {
  /** The parts' titles: "Core Concepts Edition". */
  fromTitles: string[];
  /** The purchases whose price may be credited, largest first. */
  sources: CreditSource[];
}

/**
 * What of a part's order line counts as its price: what was paid, less the
 * voluntary amount. A line written before the voluntary amount was kept
 * counts no more than the part's price is now (`legacyCap`, whole units of
 * the part's own currency), which is the most a tip could not have been.
 */
export function creditOfLine(line: {
  final_amount: number;
  unit_price: number;
  voluntary_amount: number | null;
  currency: string;
  legacyCap: { amount: number; currency: string } | null;
}): number {
  let voluntary = line.voluntary_amount;
  if (voluntary === null) {
    voluntary =
      line.legacyCap && line.legacyCap.currency === line.currency
        ? Math.max(
            0,
            line.unit_price -
              toMinorUnits(line.legacyCap.amount, line.legacyCap.currency),
          )
        : 0;
  }
  return Math.max(0, line.final_amount - voluntary);
}

/**
 * The part purchases that still count for credit, as SQL over `oi` (the
 * part's order line) and `o` (its order), for the whole course `$course`:
 *
 *  - the order is paid, and nothing of it is refunded or being refunded
 *    (a refund still waiting at the gateway counts: its money is on its way
 *    back);
 *  - its price was not already taken off another course's upgrade that was
 *    paid. One that went toward this same course again (an upgrade whose
 *    access has since ended) may count again.
 */
function creditStillStands(courseId: unknown) {
  return sql<boolean>`(
    o.status = 'paid'
    and not exists (
      select 1 from refunds r
      left join payments rp on rp.id = r.payment_id
      where r.order_id = o.id
        and r.status in ('pending', 'processed')
        and rp.error_code is distinct from ${SURPLUS_CAPTURE_ERROR_CODE}
    )
    and not exists (
      select 1 from order_items u
      join orders uo on uo.id = u.order_id
      where uo.user_id = o.user_id
        and u.credited_order_item_ids @> array[oi.id]
        and uo.status in ('paid', 'partially_refunded')
        and u.course_id is distinct from ${courseId}
    )
  )`;
}

interface CreditLineRow {
  order_item_id: string;
  order_id: string;
  part_title: string;
  final_amount: number;
  unit_price: number;
  voluntary_amount: number | null;
  currency: string;
  cap_amount: number | null;
  cap_currency: string | null;
}

function toSource(row: CreditLineRow): CreditSource {
  return {
    orderItemId: row.order_item_id,
    currency: row.currency,
    amountMinor: creditOfLine({
      final_amount: Number(row.final_amount),
      unit_price: Number(row.unit_price),
      voluntary_amount:
        row.voluntary_amount === null ? null : Number(row.voluntary_amount),
      currency: row.currency,
      legacyCap:
        row.cap_amount === null || !row.cap_currency
          ? null
          : { amount: Number(row.cap_amount), currency: row.cap_currency },
    }),
  };
}

const creditLineColumns = sql`
  oi.id as order_item_id,
  o.id as order_id,
  oi.title_snapshot as part_title,
  oi.final_amount,
  oi.unit_price,
  oi.voluntary_amount,
  o.currency,
  (select greatest(cp.price, cp.sale_price) from course_pricing cp
    where cp.course_id = oi.course_id) as cap_amount,
  (select cp.currency from course_pricing cp
    where cp.course_id = oi.course_id) as cap_currency
`;

/**
 * The courses the learner holds only part of, each with the purchases of
 * those parts whose price may come off the whole course. A part they were
 * given, or whose order was refunded in any measure (or is being refunded),
 * brings no credit.
 */
export async function listPartialHoldings(
  database: Executor,
  userId: string,
): Promise<Map<string, PartialHolding>> {
  const { rows } = await sql<
    {
      course_id: string;
      part_title: string;
      order_item_id: string | null;
    } & Partial<CreditLineRow>
  >`
    select
      g.course_id,
      part.title as part_title,
      paid.*
    from access_grants g
    join course_links cl
      on cl.linked_course_id = g.course_id and cl.section_ids is not null
    join access_grants pg
      on pg.course_id = cl.course_id and pg.user_id = g.user_id
    join courses part on part.id = cl.course_id
    left join lateral (
      select ${creditLineColumns}
      from order_items oi
      join orders o on o.id = oi.order_id
      where oi.course_id = part.id
        and o.user_id = g.user_id
        and ${creditStillStands(sql`g.course_id`)}
    ) paid on true
    where g.user_id = ${userId}
      and g.source = 'linked_course'
      and g.section_ids is not null
      and g.status = 'active'
      and (g.valid_until is null or g.valid_until > now())
      and pg.source <> 'linked_course'
      and pg.status = 'active'
      and (pg.valid_until is null or pg.valid_until > now())
  `.execute(database);

  const holdings = new Map<string, PartialHolding>();
  for (const row of rows) {
    const holding = holdings.get(row.course_id) ?? {
      fromTitles: [],
      sources: [],
    };
    if (!holding.fromTitles.includes(row.part_title)) {
      holding.fromTitles.push(row.part_title);
    }
    if (row.order_item_id) {
      const source = toSource(row as CreditLineRow);
      if (
        source.amountMinor > 0 &&
        !holding.sources.some((s) => s.orderItemId === source.orderItemId)
      ) {
        holding.sources.push(source);
      }
    }
    holdings.set(row.course_id, holding);
  }
  for (const holding of holdings.values()) {
    holding.sources.sort((a, b) => b.amountMinor - a.amountMinor);
  }
  return holdings;
}

/**
 * What `sources` are worth toward a course charged in `itemCurrency`, in
 * the pricing's unit (whole units, or minor units for a course charged its
 * price for buyers outside India). Parts paid in different currencies have
 * no one sum, and count for nothing. Paid in rupees and bought now in
 * cents, the credit is taken at the course's own rate (its price in cents
 * against its rupee price).
 */
export function creditValue(
  sources: readonly CreditSource[],
  course: {
    itemCurrency: string;
    domesticCurrency: string;
    catalogPrice: number;
    international: { salePriceMinor: number } | null;
  },
): number {
  const currencies = new Set(sources.map((source) => source.currency));
  if (currencies.size !== 1) return 0;
  const [currency] = [...currencies] as [string];
  const minor = sources.reduce((sum, source) => sum + source.amountMinor, 0);
  const major = sources.reduce(
    (sum, source) =>
      sum + Math.floor(toMajorUnits(source.amountMinor, source.currency)),
    0,
  );
  if (currency === course.itemCurrency) {
    return course.international ? minor : major;
  }
  if (
    course.international &&
    currency === course.domesticCurrency &&
    course.catalogPrice > 0
  ) {
    return Math.floor(
      (major * course.international.salePriceMinor) / course.catalogPrice,
    );
  }
  return 0;
}

/** One order line priced as an upgrade, as checked again before it is paid. */
export interface CreditedLine {
  courseId: string;
  /** The credit taken, in the order's minor units. */
  discountMinor: number;
  /**
   * The part lines its price came off. Null for an upgrade priced before
   * they were kept: then the buyer's part purchases paid before the order
   * was created stand in for them, and must still be worth the credit.
   */
  creditedOrderItemIds: readonly string[] | null;
}

/**
 * Of an order's upgrade lines, the ones whose credit no longer stands: a
 * part they counted was refunded (or is being refunded), or its price was
 * taken off another upgrade since. Returns the parts' titles; empty when
 * every credit still stands.
 *
 * With `lock`, the parts' orders are locked (in id order) until the caller's
 * transaction ends, so a refund of one waits for the payment being decided,
 * and a payment waits for a refund being reserved (refund.service.ts takes
 * the part order's row lock first, and the refund paths ask
 * listOrdersCreditedToUpgrade under it). Callers hold the upgrade order's
 * own row lock first, and every payment of the buyer takes their checkout
 * lock before that, so these locks are always taken in one order.
 */
export async function findWithdrawnUpgradeCredit(
  executor: Executor,
  input: {
    userId: string;
    /** The upgrade order, when it exists: it is not its own rival. */
    orderId?: string;
    /** When the upgrade was priced: legacy lines count parts paid before. */
    pricedAt: Date;
    lines: readonly CreditedLine[];
    lock: boolean;
  },
): Promise<string[]> {
  const lines = input.lines.filter((line) => line.discountMinor > 0);
  if (lines.length === 0) return [];

  const withdrawn: string[] = [];
  for (const line of lines) {
    const named = line.creditedOrderItemIds;
    if (named && named.length === 0) continue;
    const candidates = await sql<CreditLineRow & { order_status: string }>`
      select ${creditLineColumns}, o.status as order_status
      from order_items oi
      join orders o on o.id = oi.order_id
      where o.user_id = ${input.userId}
        and ${input.orderId ? sql`o.id <> ${input.orderId}` : sql`true`}
        and ${
          named
            ? sql`oi.id = any(${[...named]}::uuid[])`
            : sql`o.paid_at < ${input.pricedAt}
                and exists (
                  select 1 from courses pc
                  join course_links cl
                    on cl.course_id = pc.id and cl.section_ids is not null
                  where pc.id = oi.course_id and pc.unlisted
                    and cl.linked_course_id = ${line.courseId}
                )`
        }
    `.execute(executor);
    const orderIds = [...new Set(candidates.rows.map((row) => row.order_id))];
    if (input.lock && orderIds.length > 0) {
      await executor
        .selectFrom("orders")
        .select("id")
        .where("id", "in", orderIds)
        .orderBy("id")
        .forUpdate()
        .execute();
    }
    // Read again now that the parts' orders are locked.
    const standing = await sql<{ order_item_id: string }>`
      select oi.id as order_item_id
      from order_items oi
      join orders o on o.id = oi.order_id
      where oi.id = any(${candidates.rows.map((row) => row.order_item_id)}::uuid[])
        and ${creditStillStands(line.courseId)}
        and not exists (
          select 1 from order_items u
          join orders uo on uo.id = u.order_id
          where uo.user_id = o.user_id
            and u.credited_order_item_ids @> array[oi.id]
            and uo.status in ('paid', 'partially_refunded')
            and ${input.orderId ? sql`uo.id <> ${input.orderId}` : sql`true`}
            and u.course_id = ${line.courseId}
            and exists (
              select 1 from access_grants ag
              where ag.order_id = uo.id and ag.course_id = u.course_id
                and ag.status = 'active'
                and (ag.valid_until is null or ag.valid_until > now())
            )
        )
    `.execute(executor);
    const stands = new Set(standing.rows.map((row) => row.order_item_id));

    if (named) {
      for (const id of named) {
        if (stands.has(id)) continue;
        const row = candidates.rows.find((r) => r.order_item_id === id);
        withdrawn.push(row?.part_title ?? "an earlier purchase");
      }
      continue;
    }
    // An upgrade priced before its parts were kept: the parts that still
    // stand must be worth the credit it took.
    const worth = candidates.rows
      .filter((row) => stands.has(row.order_item_id))
      .reduce((sum, row) => sum + toSource(row).amountMinor, 0);
    if (worth < line.discountMinor) {
      withdrawn.push(
        ...candidates.rows
          .filter((row) => !stands.has(row.order_item_id))
          .map((row) => row.part_title),
      );
      if (withdrawn.length === 0) withdrawn.push("an earlier purchase");
    }
  }
  return [...new Set(withdrawn)];
}

/**
 * The upgrade lines of an order as findWithdrawnUpgradeCredit takes them.
 * An order line is an upgrade when it names the parts it credited, or, for
 * one priced before they were kept (no voluntary amount kept either), when
 * it is a course line with a discount on an order with no coupon (an
 * upgrade takes no coupon) or titled as an upgrade.
 */
export async function listCreditedLines(
  executor: Executor,
  order: { id: string; coupon_id: string | null; currency: string },
): Promise<CreditedLine[]> {
  const items = await executor
    .selectFrom("order_items")
    .select([
      "course_id",
      "item_type",
      "discount_amount",
      "voluntary_amount",
      "credited_order_item_ids",
      "title_snapshot",
    ])
    .where("order_id", "=", order.id)
    .execute();
  return items.flatMap((item): CreditedLine[] => {
    if (item.item_type !== "course" || !item.course_id) return [];
    if (item.discount_amount <= 0) return [];
    if (item.credited_order_item_ids) {
      return [
        {
          courseId: item.course_id,
          discountMinor: item.discount_amount,
          creditedOrderItemIds: item.credited_order_item_ids,
        },
      ];
    }
    const legacyUpgrade =
      item.voluntary_amount === null &&
      (order.coupon_id === null ||
        item.title_snapshot.includes(" (upgrade from "));
    return legacyUpgrade
      ? [
          {
            courseId: item.course_id,
            discountMinor: item.discount_amount,
            creditedOrderItemIds: null,
          },
        ]
      : [];
  });
}
