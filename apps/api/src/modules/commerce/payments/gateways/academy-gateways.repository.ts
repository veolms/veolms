import crypto from "node:crypto";
import type { PricingRegion } from "@veolms/contracts";
import type { DatabaseExecutor as Executor } from "@veolms/database";
import { sql } from "kysely";

const PROVIDER = "payglocal";

/** Every set of PayGlocal credentials, the ones in use first. */
export async function listPayGlocalRows(database: Executor) {
  return await database
    .selectFrom("creator_payment_configs")
    .selectAll()
    .where("provider", "=", PROVIDER)
    .where("account_ref", "is not", null)
    .orderBy("is_active", "desc")
    .orderBy("created_at", "desc")
    .execute();
}

/** The credentials in use, with the name of whoever connected them. */
export async function findActivePayGlocalRow(database: Executor) {
  return await database
    .selectFrom("creator_payment_configs as c")
    .leftJoin("users as u", "u.id", "c.creator_id")
    .selectAll("c")
    .select("u.display_name as connected_by")
    .where("c.provider", "=", PROVIDER)
    .where("c.is_active", "=", true)
    .orderBy("c.created_at", "desc")
    .executeTakeFirst();
}

/**
 * One change to the academy's gateways at a time: connecting, disconnecting
 * and choosing who takes which payments each depend on the others.
 */
export async function lockGatewaySettings(trx: Executor): Promise<void> {
  await sql`
    select pg_advisory_xact_lock(hashtext('veolms:payment-gateway-settings'))
  `.execute(trx);
}

/** Takes the credentials in use out of use; they stay for older payments. */
export async function retirePayGlocal(
  trx: Executor,
  now: Date,
): Promise<boolean> {
  const result = await trx
    .updateTable("creator_payment_configs")
    .set({ is_active: false, retired_at: now, updated_at: now })
    .where("provider", "=", PROVIDER)
    .where("is_active", "=", true)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

export async function insertPayGlocal(
  trx: Executor,
  values: {
    connectedBy: string;
    mode: "test" | "live";
    accountRef: string;
    encryptedKeyId: string;
    encryptedKeySecret: string;
    encryptedWebhookSecret: string;
    now: Date;
  },
): Promise<void> {
  await trx
    .insertInto("creator_payment_configs")
    .values({
      id: crypto.randomUUID(),
      creator_id: values.connectedBy,
      provider: PROVIDER,
      encrypted_key_id: values.encryptedKeyId,
      encrypted_key_secret: values.encryptedKeySecret,
      encrypted_webhook_secret: values.encryptedWebhookSecret,
      is_active: true,
      mode: values.mode,
      account_ref: values.accountRef,
      created_at: values.now,
      updated_at: values.now,
    })
    .execute();
}

export async function listRouting(database: Executor) {
  return await database
    .selectFrom("payment_gateway_routing")
    .select(["region", "provider"])
    .execute();
}

/** Sets a region's gateway, or with null gives it back to the server's rule. */
export async function saveRouting(
  trx: Executor,
  values: {
    region: PricingRegion;
    provider: string | null;
    userId: string;
    now: Date;
  },
): Promise<void> {
  if (values.provider === null) {
    await trx
      .deleteFrom("payment_gateway_routing")
      .where("region", "=", values.region)
      .execute();
    return;
  }
  const saved = {
    provider: values.provider,
    updated_by: values.userId,
    updated_at: values.now,
  };
  await trx
    .insertInto("payment_gateway_routing")
    .values({ region: values.region, ...saved })
    .onConflict((oc) => oc.column("region").doUpdateSet(saved))
    .execute();
}
