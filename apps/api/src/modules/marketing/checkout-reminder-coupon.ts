import { randomBytes, randomUUID } from "node:crypto";

import type { Database } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import { sql, type Kysely, type Transaction } from "kysely";

import { insertCoupon } from "../commerce/coupons/coupon.repository.ts";
import { isUniqueViolation } from "../commerce/shared/db-errors.ts";

/**
 * The one-time discount in a checkout reminder's second email
 * (docs/prd/checkout-reminders-v1.md): one coupon for one order, for that
 * course only, made when the email is about to go out. The row it was made
 * for is the only thing that points at it (`recipients.coupon_id`), which is
 * also how the coupon list knows to leave it out.
 */

/** Crockford base32: no I, L, O or U, so a code is easy to read out. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_PREFIX = "REMIND-";
const CODE_LENGTH = 8;
const CODE_TRIES = 3;
const HOUR_MS = 60 * 60 * 1000;

export interface ReminderCoupon {
  code: string;
  percentOff: number;
  expiresAt: Date;
}

/** The claimed row the coupon is for, with the lease it holds. */
export interface ReminderCouponRow {
  id: string;
  coupon_id: string | null;
  course_id: string;
  lease: Date;
}

/** The row was taken over (or is no longer pending) while its coupon was made. */
export class ReminderLeaseLostError extends Error {
  constructor() {
    super("The reminder was taken over before its coupon was saved");
    this.name = "ReminderLeaseLostError";
  }
}

/**
 * What became of the coupon: made (or found), none to be had (the email
 * goes without one), or the row is no longer this sender's, so the email
 * must not go at all.
 */
export type ReminderCouponOutcome =
  | { kind: "issued"; coupon: ReminderCoupon }
  | { kind: "none" }
  | { kind: "lease_lost" };

export function newReminderCouponCode(): string {
  const bytes = randomBytes(CODE_LENGTH);
  let code = "";
  for (const byte of bytes) code += ALPHABET[byte % ALPHABET.length];
  return `${CODE_PREFIX}${code}`;
}

/**
 * The row's coupon: the one it already has (a retried send), or a new one
 * saved on the row. Null when a free code could not be found; a row that
 * is no longer this sender's throws, so the caller's transaction undoes the
 * coupon it just made.
 */
export async function ensureReminderCoupon(
  trx: Transaction<Database>,
  row: ReminderCouponRow,
  coupon: { percentOff: number; expiresHours: number },
  now: Date,
): Promise<ReminderCoupon | null> {
  if (row.coupon_id) {
    const found = await trx
      .selectFrom("coupons")
      .select(["code", "discount_value", "expires_at"])
      .where("id", "=", row.coupon_id)
      .executeTakeFirst();
    return found
      ? {
          code: found.code,
          percentOff: Number(found.discount_value),
          expiresAt: found.expires_at,
        }
      : null;
  }

  const expiresAt = new Date(now.getTime() + coupon.expiresHours * HOUR_MS);
  for (let attempt = 0; attempt < CODE_TRIES; attempt += 1) {
    const code = newReminderCouponCode();
    const id = randomUUID();
    // A clash aborts the whole transaction unless it is undone on its own.
    await sql`savepoint reminder_coupon`.execute(trx);
    try {
      await insertCoupon(trx, {
        id,
        code,
        description: "Checkout reminder",
        discount_type: "percentage",
        discount_value: coupon.percentOff,
        starts_at: now,
        expires_at: expiresAt,
        global_usage_limit: 1,
        per_user_limit: 1,
        is_active: true,
        restricted_course_ids: [row.course_id],
        created_by: null,
      });
    } catch (error) {
      if (!isUniqueViolation(error, "coupons_code_key")) throw error;
      await sql`rollback to savepoint reminder_coupon`.execute(trx);
      continue;
    }
    await sql`release savepoint reminder_coupon`.execute(trx);

    const saved = await trx
      .updateTable("marketing_email_recipients")
      .set({ coupon_id: id })
      .where("id", "=", row.id)
      .where("locked_until", "=", row.lease)
      .where("status", "=", "pending")
      .executeTakeFirst();
    if (Number(saved.numUpdatedRows) !== 1) {
      throw new ReminderLeaseLostError();
    }
    return { code, percentOff: coupon.percentOff, expiresAt };
  }
  return null;
}

/**
 * Makes (or finds) the row's coupon in its own transaction. A row taken
 * over meanwhile is `lease_lost`: the caller must not send. Any other
 * failure leaves the email to go out without a coupon; the log line names
 * the row and the database error's code and rule, never the coupon code
 * (a Postgres error's detail can quote it).
 */
export async function issueReminderCoupon(
  database: Kysely<Database>,
  row: ReminderCouponRow,
  coupon: { percentOff: number; expiresHours: number },
  now: Date,
  log: FastifyBaseLogger,
): Promise<ReminderCouponOutcome> {
  try {
    const issued = await database
      .transaction()
      .execute((trx) => ensureReminderCoupon(trx, row, coupon, now));
    if (!issued) {
      log.warn(
        { event: "marketing.coupon_failed", recipientId: row.id },
        "No free reminder coupon code; the email goes without one",
      );
    }
    return issued ? { kind: "issued", coupon: issued } : { kind: "none" };
  } catch (error) {
    if (error instanceof ReminderLeaseLostError) return { kind: "lease_lost" };
    log.warn(
      {
        event: "marketing.coupon_failed",
        recipientId: row.id,
        ...databaseErrorFields(error),
      },
      "Reminder coupon could not be made; the email goes without one",
    );
    return { kind: "none" };
  }
}

/** A database error's SQLSTATE and rule name, nothing that may quote values. */
function databaseErrorFields(error: unknown): {
  code?: string;
  constraint?: string;
} {
  if (typeof error !== "object" || error === null) return {};
  const { code, constraint } = error as {
    code?: unknown;
    constraint?: unknown;
  };
  return {
    ...(typeof code === "string" ? { code } : {}),
    ...(typeof constraint === "string" ? { constraint } : {}),
  };
}
