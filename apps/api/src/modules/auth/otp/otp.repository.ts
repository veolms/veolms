import { sql } from "kysely";

import { OTP_MAX_ATTEMPTS } from "../shared/auth.constants.ts";
import type { IdentifierType } from "../shared/auth.types.ts";
import { clientNetworkKey } from "../shared/client-network.ts";
import type { Executor } from "../shared/repository.types.ts";

/**
 * A stored code refers to the account that asked for it. That account's lock
 * is taken before any code's, as a staff change of its contact does.
 */
export async function holdRequester(
  transaction: Executor,
  userId: string | null | undefined,
): Promise<void> {
  if (!userId) return;
  await transaction
    .selectFrom("users")
    .select("id")
    .where("id", "=", userId)
    .forKeyShare()
    .execute();
}

export function findMatchingActiveOtp(
  database: Executor,
  input: {
    identifier: string;
    identifierType: IdentifierType;
    purpose: string;
    codeHash: string;
    now: Date;
  },
) {
  return database
    .selectFrom("otp_codes")
    .select(["id", "attempts"])
    .where("identifier", "=", input.identifier)
    .where("identifier_type", "=", input.identifierType)
    .where("purpose", "=", input.purpose)
    .where("code_hash", "=", input.codeHash)
    .where("consumed_at", "is", null)
    .where("expires_at", ">", input.now)
    .executeTakeFirst();
}

/**
 * Judges one guess at a code, and counts it, in a single statement.
 *
 * The live code rows for the address are locked first, so guesses are
 * judged strictly one after another: a wrong guess is counted before the
 * next one is looked at, and the fifth retires the code. Checking a guess
 * and counting it in separate statements let every guess of a parallel
 * burst be checked before any was counted, so an attacker had as many
 * tries per code as they could send at once.
 *
 * A right guess consumes the code when `consume` is set. A wrong guess is
 * not counted against a code whose hash is `unchargedCodeHash` (a shared
 * test account's fixed code, which other testers are using).
 */
export async function judgeOtpGuess(
  database: Executor,
  input: {
    identifier: string;
    identifierType: IdentifierType;
    purpose: string;
    codeHash: string;
    now: Date;
    consume: boolean;
    unchargedCodeHash: string | null;
  },
): Promise<boolean> {
  const result = await sql<{ matched: boolean }>`
    with live as (
      select id, code_hash
      from otp_codes
      where identifier = ${input.identifier}
        and identifier_type = ${input.identifierType}
        and purpose = ${input.purpose}
        and consumed_at is null
        and expires_at > ${input.now}
        and attempts < ${OTP_MAX_ATTEMPTS}
      order by id
      for update
    ),
    hit as (
      select id from live where code_hash = ${input.codeHash} limit 1
    ),
    judged as (
      update otp_codes as code
      set attempts = case
            when exists (select 1 from hit) then code.attempts
            when code.code_hash is not distinct from ${input.unchargedCodeHash}::text
              then code.attempts
            else code.attempts + 1
          end,
          consumed_at = case
            when code.id = (select id from hit) and ${input.consume}::boolean
              then ${input.now}::timestamptz
            when not exists (select 1 from hit)
              and code.code_hash is distinct from ${input.unchargedCodeHash}::text
              and code.attempts + 1 >= ${OTP_MAX_ATTEMPTS}
              then ${input.now}::timestamptz
            else code.consumed_at
          end
      from live
      where code.id = live.id
      returning code.id
    )
    select exists (select 1 from hit) as matched,
           (select count(*) from judged) as judged_rows
  `.execute(database);
  return result.rows[0]?.matched === true;
}

/**
 * Matches and consumes a valid code in one statement — the success path of
 * findMatchingActiveOtp + consumeOtp without the second round trip. Returns
 * false whenever the code cannot be consumed (wrong code, expired, attempts
 * exhausted, lost a race); the caller then runs the two-step path, which
 * owns attempt accounting and the exact failure responses.
 */
export async function consumeMatchingActiveOtp(
  database: Executor,
  input: {
    identifier: string;
    identifierType: IdentifierType;
    purpose: string;
    codeHash: string;
    now: Date;
  },
): Promise<boolean> {
  const result = await database
    .updateTable("otp_codes")
    .set({ consumed_at: input.now })
    .where("id", "=", (eb) =>
      eb
        .selectFrom("otp_codes")
        .select("id")
        .where("identifier", "=", input.identifier)
        .where("identifier_type", "=", input.identifierType)
        .where("purpose", "=", input.purpose)
        .where("code_hash", "=", input.codeHash)
        .where("consumed_at", "is", null)
        .where("expires_at", ">", input.now)
        .limit(1),
    )
    .where("consumed_at", "is", null)
    .where("expires_at", ">", input.now)
    .where("attempts", "<", OTP_MAX_ATTEMPTS)
    .executeTakeFirst();

  return Number(result.numUpdatedRows) > 0;
}

export async function retireOutstandingOtps(
  database: Executor,
  input: {
    identifier: string;
    identifierType: IdentifierType;
    purpose: string;
    now: Date;
  },
): Promise<void> {
  await database
    .updateTable("otp_codes")
    .set({ consumed_at: input.now })
    .where("identifier", "=", input.identifier)
    .where("identifier_type", "=", input.identifierType)
    .where("purpose", "=", input.purpose)
    .where("consumed_at", "is", null)
    .execute();
}

/**
 * Retires every code still open for these addresses, whatever it is for, and
 * every code this person asked for: their account's contact has changed.
 */
export async function retireCodesOfAccount(
  database: Executor,
  input: { userId: string; identifiers: readonly string[]; now: Date },
): Promise<void> {
  await database
    .updateTable("otp_codes")
    .set({ consumed_at: input.now })
    .where("consumed_at", "is", null)
    .where((eb) =>
      eb.or([
        eb("requester_user_id", "=", input.userId),
        ...(input.identifiers.length > 0
          ? [eb("identifier", "in", [...input.identifiers])]
          : []),
      ]),
    )
    .execute();
}

/** Removes an OTP that was never delivered so it does not count toward send limits. */
export async function deleteOtp(
  database: Executor,
  otpId: string,
): Promise<void> {
  await database.deleteFrom("otp_codes").where("id", "=", otpId).execute();
}

export async function hasOtpSince(
  database: Executor,
  input: {
    identifier: string;
    identifierType: IdentifierType;
    purpose: string;
    since: Date;
  },
): Promise<boolean> {
  const row = await database
    .selectFrom("otp_codes")
    .select("id")
    .where("identifier", "=", input.identifier)
    .where("identifier_type", "=", input.identifierType)
    .where("purpose", "=", input.purpose)
    .where("created_at", ">", input.since)
    .executeTakeFirst();

  return Boolean(row);
}

export async function countOtpsSince(
  database: Executor,
  input: {
    identifier: string;
    identifierType: IdentifierType;
    purpose: string;
    since: Date;
    /** Count only sends requested from this address. */
    requesterIp?: string | undefined;
  },
): Promise<number> {
  let query = database
    .selectFrom("otp_codes")
    .select((eb) => eb.fn.count<string>("id").as("count"))
    .where("identifier", "=", input.identifier)
    .where("identifier_type", "=", input.identifierType)
    .where("purpose", "=", input.purpose)
    .where("created_at", ">", input.since);

  if (input.requesterIp) {
    query = query.where(
      "requester_ip",
      "=",
      clientNetworkKey(input.requesterIp),
    );
  }

  const row = await query.executeTakeFirst();
  return Number(row?.count ?? 0);
}

/** Codes requested from one network address, across every destination. */
export async function countOtpsRequestedFromIpSince(
  database: Executor,
  input: { requesterIp: string; since: Date },
): Promise<number> {
  const row = await database
    .selectFrom("otp_codes")
    .select((eb) => eb.fn.count<string>("id").as("count"))
    .where("requester_ip", "=", clientNetworkKey(input.requesterIp))
    .where("created_at", ">", input.since)
    .executeTakeFirst();

  return Number(row?.count ?? 0);
}

/**
 * How many different destinations one network address asked a sign-up code
 * for, not counting `excluding` (the one being requested now).
 */
export async function countSignupDestinationsFromIpSince(
  database: Executor,
  input: {
    requesterIp: string;
    since: Date;
    excluding: { identifier: string; identifierType: IdentifierType };
  },
): Promise<number> {
  const row = await database
    .selectFrom("otp_codes")
    .select(
      sql<string>`count(distinct (identifier_type || ':' || identifier))`.as(
        "count",
      ),
    )
    .where("requester_ip", "=", clientNetworkKey(input.requesterIp))
    .where("purpose", "in", ["email_verification", "phone_verification"])
    .where("requester_user_id", "is", null)
    .where("created_at", ">", input.since)
    .where((eb) =>
      eb.not(
        eb.and([
          eb("identifier", "=", input.excluding.identifier),
          eb("identifier_type", "=", input.excluding.identifierType),
        ]),
      ),
    )
    .executeTakeFirst();

  return Number(row?.count ?? 0);
}

/** Sends a signed-in user has requested, across every destination. */
export async function countOtpsRequestedByUserSince(
  database: Executor,
  input: { userId: string; since: Date },
): Promise<number> {
  const row = await database
    .selectFrom("otp_codes")
    .select((eb) => eb.fn.count<string>("id").as("count"))
    .where("requester_user_id", "=", input.userId)
    .where("created_at", ">", input.since)
    .executeTakeFirst();

  return Number(row?.count ?? 0);
}

export async function insertOtp(
  database: Executor,
  input: {
    id: string;
    identifier: string;
    identifierType: IdentifierType;
    purpose: string;
    codeHash: string;
    expiresAt: Date;
    requesterIp?: string | null | undefined;
    requesterUserId?: string | null | undefined;
  },
): Promise<void> {
  await database
    .insertInto("otp_codes")
    .values({
      id: input.id,
      identifier: input.identifier,
      identifier_type: input.identifierType,
      purpose: input.purpose,
      code_hash: input.codeHash,
      attempts: 0,
      expires_at: input.expiresAt,
      consumed_at: null,
      // Stored as the network it is counted under (an IPv6 /64).
      requester_ip: input.requesterIp
        ? clientNetworkKey(input.requesterIp)
        : null,
      requester_user_id: input.requesterUserId ?? null,
    })
    .execute();
}
