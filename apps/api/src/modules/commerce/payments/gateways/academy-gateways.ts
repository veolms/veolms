import {
  ALL_CACHE_TAG,
  invalidateCache,
  registerCache,
} from "@veolms/api-core";
import type { PaymentGateway, PricingRegion } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import {
  PayGlocalPaymentGateway,
  parsePayGlocalPrivateKey,
  parsePayGlocalPublicKey,
  setAcademyGatewaysSource,
  type PayGlocalAccount,
} from "@veolms/services/payment";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";
import { z } from "zod";

import { config } from "../../../../config.ts";
import { decryptSecret } from "../../../../lib/secret-crypto.ts";
import { secureCompare } from "../../../../lib/secure-compare.ts";
import { pricingRegionForCountry } from "../../shared/pricing-region.ts";
import * as repository from "./academy-gateways.repository.ts";

/**
 * The gateways the academy connected itself, and its choice of gateway for
 * each region (Platform → Payments), as the payment code asks for them.
 *
 * That code asks without waiting, so both are read and decrypted ahead of
 * use (`PaymentGateways.ready`) and kept in this process's memory: for half
 * a minute, or until a change, which drops them in every process. They are
 * not kept in a cache from `createCache`: those hold nothing while caching
 * is off, and payments must use the right gateway either way.
 */

const TTL_MS = 30_000;
const TAG = "payments:gateways";

/** What `encrypted_key_secret` holds of PayGlocal's credentials. */
export const payGlocalSecretSchema = z.strictObject({
  publicKeyId: z.string(),
  publicKey: z.string(),
  privateKeyId: z.string(),
  privateKey: z.string(),
  keyMerchantId: z.string().optional(),
  apiBaseUrl: z.string(),
});
export type PayGlocalSecret = z.infer<typeof payGlocalSecretSchema>;

interface Loaded {
  payGlocal: PayGlocalPaymentGateway | null;
  webhookSecrets: readonly string[];
  routing: ReadonlyMap<PricingRegion, string>;
  at: number;
}

let loaded: Loaded | null = null;
let loading: Promise<void> | null = null;
/** Counts the changes, so a read that began before one is not kept. */
let changes = 0;
let bound: { database: Kysely<Database>; logger?: FastifyBaseLogger } | null =
  null;

/**
 * Has it read again before it is next used (`ready`). What was read stays
 * until then: a payment under way between `ready` and its use must not find
 * its gateway gone, or be given another one.
 */
function markStale(): void {
  changes += 1;
  if (loaded) loaded = { ...loaded, at: 0 };
}

registerCache({
  name: "payments.academy-gateways",
  invalidate(tags) {
    if (tags.has(ALL_CACHE_TAG) || tags.has(TAG)) markStale();
  },
  clear: markStale,
  stats: () => ({
    name: "payments.academy-gateways",
    entries: loaded ? 1 : 0,
    bytes: 0,
    maxBytes: 0,
    hits: 0,
    misses: 0,
    loads: 0,
    loadFailures: 0,
    discardedLoads: 0,
    invalidatedEntries: 0,
    evictions: 0,
  }),
});

/**
 * Whether learners' payments may go through test keys: not where real ones
 * are taken, or anyone with a test card would get courses for nothing. A
 * live Razorpay key says so as well as the deployment does, in case the
 * deployment was not marked.
 */
export function testGatewaysAllowed(): boolean {
  if (config.TEST_SITE) return true;
  return (
    !config.PRODUCTION_DEPLOYMENT &&
    !config.RAZORPAY_KEY_ID?.startsWith("rzp_live_")
  );
}

/** After the academy's gateways or its choice changed (every process). */
export function academyGatewaysChanged(): void {
  invalidateCache([TAG]);
}

type Row = Awaited<ReturnType<typeof repository.listPayGlocalRows>>[number];

/** A row's credentials, ready to use. Throws when they cannot be read. */
export function toPayGlocalAccount(
  row: Pick<
    Row,
    "account_ref" | "mode" | "encrypted_key_id" | "encrypted_key_secret"
  >,
): PayGlocalAccount {
  const secret = payGlocalSecretSchema.parse(
    JSON.parse(decryptSecret(row.encrypted_key_secret)),
  );
  return {
    ref: row.account_ref!,
    mode: row.mode === "live" ? "live" : "test",
    apiBaseUrl: secret.apiBaseUrl,
    merchantId: decryptSecret(row.encrypted_key_id),
    publicKeyId: secret.publicKeyId,
    publicKey: parsePayGlocalPublicKey(secret.publicKey),
    privateKeyId: secret.privateKeyId,
    privateKey: parsePayGlocalPrivateKey(secret.privateKey),
    keyMerchantId: secret.keyMerchantId,
  };
}

export function createPayGlocalGateway(accounts: {
  active?: PayGlocalAccount;
  retired?: readonly PayGlocalAccount[];
}): PayGlocalPaymentGateway {
  return new PayGlocalPaymentGateway({
    ...accounts,
    baseUrls: {
      test: config.PAYGLOCAL_API_URL_TEST,
      live: config.PAYGLOCAL_API_URL_LIVE,
    },
  });
}

async function read(
  database: Kysely<Database>,
  logger?: FastifyBaseLogger,
): Promise<Omit<Loaded, "at">> {
  const [rows, routing] = await Promise.all([
    repository.listPayGlocalRows(database),
    repository.listRouting(database),
  ]);
  const usable = rows.flatMap((row) => {
    try {
      return [
        {
          active: row.is_active,
          account: toPayGlocalAccount(row),
          webhookSecret: row.encrypted_webhook_secret
            ? decryptSecret(row.encrypted_webhook_secret)
            : null,
        },
      ];
    } catch {
      // Without the reason: it can quote what could not be read.
      logger?.error(
        { accountRef: row.account_ref },
        "Stored PayGlocal credentials cannot be read; payments made with them cannot be checked or refunded",
      );
      return [];
    }
  });
  // Test keys take no new payments on a live site, however they came to be
  // chosen (a database moved from a test site, say).
  const active = usable.find(
    (one) =>
      one.active && (one.account.mode === "live" || testGatewaysAllowed()),
  );
  return {
    payGlocal:
      usable.length > 0
        ? createPayGlocalGateway({
            ...(active ? { active: active.account } : {}),
            retired: usable
              .filter((one) => one !== active)
              .map((one) => one.account),
          })
        : null,
    webhookSecrets: usable.flatMap((one) => one.webhookSecret ?? []),
    routing: new Map(routing.map((row) => [row.region, row.provider])),
  };
}

async function load(): Promise<void> {
  for (;;) {
    if (!bound) return;
    const before = changes;
    const next = await read(bound.database, bound.logger);
    if (before !== changes) continue;
    loaded = { ...next, at: Date.now() };
    return;
  }
}

async function ready(): Promise<void> {
  if (loaded && Date.now() - loaded.at < TTL_MS) return;
  loading ??= load().finally(() => {
    loading = null;
  });
  await loading;
}

/** Whether a webhook address's secret is one of ours. */
export async function isPayGlocalWebhookSecret(
  secret: string,
): Promise<boolean> {
  await ready();
  return (loaded?.webhookSecrets ?? []).some((known) =>
    secureCompare(secret, known),
  );
}

/**
 * Points the payment code at the academy's own gateways. Called where the
 * gateway routes are registered, so in every app built on core's routes.
 */
export function bindAcademyGateways(
  database: Kysely<Database>,
  logger?: FastifyBaseLogger,
): void {
  bound = { database, ...(logger ? { logger } : {}) };
  changes += 1;
  loaded = null;
  setAcademyGatewaysSource({
    ready,
    gateways: (): readonly PaymentGateway[] =>
      loaded?.payGlocal ? [loaded.payGlocal] : [],
    // The region the price is chosen by, so the gateway is too.
    providerFor: (country) =>
      loaded?.routing.get(pricingRegionForCountry(country)) ?? null,
  });
}
