import crypto from "node:crypto";
import type {
  CheckPaymentGatewayResponse,
  ConnectPayGlocalRequest,
  PaymentGatewayRouting,
  PaymentGateways,
  PaymentGatewaySettings,
  PaymentGatewayStatus,
  PaymentProvider,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import {
  PayGlocalKeyError,
  isSameKeyPair,
  newPayGlocalAccountRef,
  parsePayGlocalPrivateKey,
  parsePayGlocalPublicKey,
  type PayGlocalAccount,
} from "@veolms/services/payment";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import { config } from "../../../../config.ts";
import { AppError } from "../../../../lib/errors.ts";
import { decryptSecret, encryptSecret } from "../../../../lib/secret-crypto.ts";
import { toPaymentProvider } from "../payment.mapper.ts";
import {
  academyGatewaysChanged,
  createPayGlocalGateway,
  testGatewaysAllowed,
  toPayGlocalAccount,
  type PayGlocalSecret,
} from "./academy-gateways.ts";
import * as repository from "./academy-gateways.repository.ts";

/**
 * Platform → Payments: connecting PayGlocal, and choosing which gateway
 * takes the payments from India and from outside it. Keys are checked with
 * PayGlocal before anything is stored, encrypted when stored, and never
 * sent back. Replaced and disconnected keys stay, encrypted, for the
 * payments made with them (academy-gateways.repository.ts).
 */
export interface PaymentGatewaySettingsService {
  getSettings(): Promise<PaymentGatewaySettings>;
  connectPayGlocal(
    userId: string,
    request: ConnectPayGlocalRequest,
    requestHost: string,
  ): Promise<PaymentGatewaySettings>;
  checkPayGlocal(): Promise<CheckPaymentGatewayResponse>;
  disconnectPayGlocal(userId: string): Promise<PaymentGatewaySettings>;
  saveRouting(
    userId: string,
    routing: PaymentGatewayRouting,
  ): Promise<PaymentGatewaySettings>;
}

const ENCRYPTION_KEY_PLACEHOLDER =
  "default_mfa_encryption_key_at_least_32_chars_long";

function isLocalHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname.endsWith(".localhost")
  );
}

/** Not while the key everything is encrypted with is the published one. */
function keysCanBeStored(): boolean {
  return (
    config.MFA_ENCRYPTION_KEY !== ENCRYPTION_KEY_PLACEHOLDER ||
    isLocalHost(new URL(config.WEB_URL).hostname)
  );
}

function mask(value: string): string {
  return value.length <= 12
    ? `${value.slice(0, 2)}••••${value.slice(-2)}`
    : `${value.slice(0, 8)}••••${value.slice(-4)}`;
}

function badRequest(code: string, message: string): AppError {
  return new AppError(400, code, message);
}

export function createPaymentGatewaySettingsService({
  database,
  paymentGateways,
  logger,
}: {
  database: Kysely<Database>;
  paymentGateways: PaymentGateways;
  logger: FastifyBaseLogger;
}): PaymentGatewaySettingsService {
  /** A gateway whose keys are in the server's settings. */
  function serverGateway(provider: PaymentProvider): PaymentGatewayStatus {
    const razorpayKey =
      provider === "razorpay" ? config.RAZORPAY_KEY_ID : undefined;
    const mode =
      provider === "razorpay"
        ? razorpayKey?.startsWith("rzp_live_")
          ? ("live" as const)
          : razorpayKey
            ? ("test" as const)
            : null
        : provider === "dodo"
          ? config.DODO_PAYMENTS_ENVIRONMENT === "live_mode"
            ? ("live" as const)
            : ("test" as const)
          : provider === "cashfree"
            ? config.CASHFREE_ENVIRONMENT === "production"
              ? ("live" as const)
              : ("test" as const)
            : null;
    return {
      provider,
      // Razorpay is set up without its keys too, off production.
      connected: provider !== "razorpay" || Boolean(razorpayKey),
      keysFrom: "server",
      mode,
      account: razorpayKey ? mask(razorpayKey) : null,
      connectedBy: null,
      connectedAt: null,
      webhookUrl: null,
    };
  }

  async function payGlocalStatus(): Promise<PaymentGatewayStatus> {
    const row = await repository.findActivePayGlocalRow(database);
    let account: string | null = null;
    let webhookUrl: string | null = null;
    if (row) {
      try {
        const stored = toPayGlocalAccount(row);
        account = mask(stored.merchantId);
        webhookUrl = row.encrypted_webhook_secret
          ? `${stored.apiBaseUrl}/webhooks/payglocal/${decryptSecret(row.encrypted_webhook_secret)}`
          : null;
      } catch {
        // Stored under another server key: connected, but not readable.
        account = "••••";
      }
    }
    return {
      provider: "payglocal",
      connected: Boolean(row),
      keysFrom: "academy",
      mode: row?.mode ?? null,
      account,
      connectedBy: row?.connected_by ?? null,
      connectedAt: row ? row.created_at.toISOString() : null,
      webhookUrl,
    };
  }

  async function listGateways(): Promise<PaymentGatewayStatus[]> {
    await paymentGateways.ready?.();
    return [
      ...paymentGateways.all
        .map((gateway) => gateway.providerName)
        .filter((provider) => provider !== "payglocal")
        .map(serverGateway),
      await payGlocalStatus(),
    ];
  }

  async function readRouting(
    executor: Parameters<typeof repository.listRouting>[0] = database,
  ): Promise<PaymentGatewayRouting> {
    const rows = await repository.listRouting(executor);
    const of = (region: string) => {
      const row = rows.find((one) => one.region === region);
      return row ? toPaymentProvider(row.provider) : null;
    };
    return { domestic: of("domestic"), international: of("international") };
  }

  async function getSettings(): Promise<PaymentGatewaySettings> {
    const gateways = await listGateways();
    const serverRule = (country: string) =>
      (paymentGateways.defaultForCountry?.(country) ?? paymentGateways.primary)
        .providerName;
    return {
      gateways,
      routing: await readRouting(),
      defaults: {
        domestic: serverRule("IN"),
        // Any country outside India: the server's rule for all the others.
        international: serverRule("US"),
      },
      testGatewaysAllowed: testGatewaysAllowed(),
      keysCanBeStored: keysCanBeStored(),
    };
  }

  function readAccount(request: ConnectPayGlocalRequest): PayGlocalAccount {
    try {
      const publicKey = parsePayGlocalPublicKey(request.publicKey);
      const privateKey = parsePayGlocalPrivateKey(request.privateKey);
      if (isSameKeyPair(publicKey, privateKey)) {
        throw new PayGlocalKeyError(
          "publicKey",
          "This is the public half of your own key. Paste PayGlocal's public key (PayGlocal Common Certificate) here.",
        );
      }
      return {
        ref: newPayGlocalAccountRef(),
        mode: request.mode,
        apiBaseUrl: request.apiBaseUrl.replace(/\/+$/u, ""),
        merchantId: request.merchantId,
        publicKeyId: request.publicKeyId,
        publicKey,
        privateKeyId: request.privateKeyId,
        privateKey,
        keyMerchantId: request.privateKeyMerchantId,
      };
    } catch (err) {
      if (!(err instanceof PayGlocalKeyError)) throw err;
      throw new AppError(400, "PAYMENT_KEYS_INVALID", err.message, [
        { path: err.field, message: err.message },
      ]);
    }
  }

  /**
   * Buyers come back from PayGlocal through this address, so it has to be
   * the API's own: the host this very request was made to, or the one the
   * server's settings give it.
   */
  function apiBaseUrlFor(
    request: ConnectPayGlocalRequest,
    requestHost: string,
  ): string {
    const given = new URL(request.apiBaseUrl);
    const ownHosts = [
      requestHost,
      ...(config.API_PUBLIC_URL && URL.canParse(config.API_PUBLIC_URL)
        ? [new URL(config.API_PUBLIC_URL).host]
        : []),
    ];
    const secure =
      given.protocol === "https:" ||
      (request.mode === "test" && isLocalHost(given.hostname));
    if (
      !secure ||
      !ownHosts.includes(given.host) ||
      given.username !== "" ||
      given.search !== "" ||
      given.hash !== "" ||
      !/\/v1\/?$/u.test(given.pathname)
    ) {
      throw badRequest(
        "PAYMENT_RETURN_ADDRESS_INVALID",
        "This server's public address could not be confirmed, so PayGlocal would not know where to send buyers back. Ask whoever runs the server to set API_PUBLIC_URL.",
      );
    }
    return `${given.origin}${given.pathname.replace(/\/+$/u, "")}`;
  }

  async function connectPayGlocal(
    userId: string,
    request: ConnectPayGlocalRequest,
    requestHost: string,
  ): Promise<PaymentGatewaySettings> {
    if (!keysCanBeStored()) {
      throw new AppError(
        409,
        "PAYMENT_KEYS_CANNOT_BE_STORED",
        "Payment keys can't be stored safely on this server yet: its encryption key is not set. Ask whoever runs the server to set MFA_ENCRYPTION_KEY.",
      );
    }
    const apiBaseUrl = apiBaseUrlFor(request, requestHost);
    const account = { ...readAccount(request), apiBaseUrl };
    await assertRoutable(account.mode);

    const check = await createPayGlocalGateway({
      active: account,
    }).checkCredentials(account);
    if (check === "rejected") {
      throw badRequest(
        "PAYMENT_KEYS_REJECTED",
        `PayGlocal didn't accept these details. Check that they are all from PayGlocal's ${request.mode === "live" ? "live" : "test"} dashboard, and that the Merchant ID and key IDs match the key files.`,
      );
    }
    if (check === "unreachable") {
      // Not a 5xx, whose message would not reach the page.
      throw new AppError(
        409,
        "PAYMENT_GATEWAY_UNREACHABLE",
        "We couldn't reach PayGlocal to check the details. Nothing was saved; try again in a minute.",
      );
    }

    const secret: PayGlocalSecret = {
      publicKeyId: request.publicKeyId,
      publicKey: request.publicKey,
      privateKeyId: request.privateKeyId,
      privateKey: request.privateKey,
      keyMerchantId: request.privateKeyMerchantId,
      apiBaseUrl,
    };
    await database.transaction().execute(async (trx) => {
      await repository.lockGatewaySettings(trx);
      await assertRoutable(account.mode, trx);
      const rows = await repository.listPayGlocalRows(trx);
      // The webhook address PayGlocal was given stays good.
      const webhookSecret = rows.find(
        (row) => row.is_active,
      )?.encrypted_webhook_secret;
      // Ids of two sets of credentials must never be taken for each other.
      let ref = account.ref;
      while (rows.some((row) => row.account_ref === ref)) {
        ref = newPayGlocalAccountRef();
      }
      const now = new Date();
      await repository.retirePayGlocal(trx, now);
      await repository.insertPayGlocal(trx, {
        connectedBy: userId,
        mode: account.mode,
        accountRef: ref,
        encryptedKeyId: encryptSecret(account.merchantId),
        encryptedKeySecret: encryptSecret(JSON.stringify(secret)),
        encryptedWebhookSecret:
          webhookSecret ??
          encryptSecret(crypto.randomBytes(24).toString("base64url")),
        now,
      });
    });
    academyGatewaysChanged();
    logger.info(
      { userId, mode: account.mode },
      "PayGlocal connected in Platform → Payments",
    );
    return await getSettings();
  }

  /** Test keys may not take the place of keys learners' payments go through. */
  async function assertRoutable(
    mode: "test" | "live",
    executor: Parameters<typeof repository.listRouting>[0] = database,
  ): Promise<void> {
    if (mode === "live" || testGatewaysAllowed()) return;
    const routing = await readRouting(executor);
    if (Object.values(routing).includes("payglocal")) {
      throw new AppError(
        409,
        "TEST_GATEWAY_NOT_ALLOWED",
        "Payments go through PayGlocal now, and this is a live site: test keys can't replace its live ones. Choose another gateway for those payments first.",
      );
    }
  }

  async function checkPayGlocal(): Promise<CheckPaymentGatewayResponse> {
    const row = await repository.findActivePayGlocalRow(database);
    if (!row?.account_ref) throw notConnected();
    let account: PayGlocalAccount;
    try {
      account = toPayGlocalAccount(row);
    } catch {
      return { result: "rejected" };
    }
    return {
      result: await createPayGlocalGateway({
        active: account,
      }).checkCredentials(account),
    };
  }

  function notConnected(): AppError {
    return new AppError(
      404,
      "PAYMENT_GATEWAY_NOT_CONNECTED",
      "PayGlocal is not connected.",
    );
  }

  async function disconnectPayGlocal(
    userId: string,
  ): Promise<PaymentGatewaySettings> {
    await database.transaction().execute(async (trx) => {
      await repository.lockGatewaySettings(trx);
      const routing = await readRouting(trx);
      if (Object.values(routing).includes("payglocal")) {
        throw new AppError(
          409,
          "PAYMENT_GATEWAY_IN_USE",
          "Payments go through PayGlocal now. Choose another gateway for them first.",
        );
      }
      if (!(await repository.retirePayGlocal(trx, new Date()))) {
        throw notConnected();
      }
    });
    academyGatewaysChanged();
    logger.info({ userId }, "PayGlocal disconnected in Platform → Payments");
    return await getSettings();
  }

  async function saveRouting(
    userId: string,
    routing: PaymentGatewayRouting,
  ): Promise<PaymentGatewaySettings> {
    await paymentGateways.ready?.();
    await database.transaction().execute(async (trx) => {
      await repository.lockGatewaySettings(trx);
      const payGlocal = await repository.findActivePayGlocalRow(trx);
      for (const provider of [routing.domestic, routing.international]) {
        if (provider === null) continue;
        const status =
          provider === "payglocal"
            ? { connected: Boolean(payGlocal), mode: payGlocal?.mode ?? null }
            : paymentGateways.get(provider)
              ? serverGateway(provider)
              : { connected: false, mode: null };
        if (!status.connected) {
          throw new AppError(
            409,
            "PAYMENT_GATEWAY_NOT_CONNECTED",
            "Connect this gateway before choosing it for payments.",
          );
        }
        if (
          provider === "payglocal" &&
          status.mode !== "live" &&
          !testGatewaysAllowed()
        ) {
          throw new AppError(
            409,
            "TEST_GATEWAY_NOT_ALLOWED",
            "PayGlocal is connected with test keys, and this is a live site. Connect its live keys before choosing it for payments.",
          );
        }
      }
      const now = new Date();
      for (const region of ["domestic", "international"] as const) {
        await repository.saveRouting(trx, {
          region,
          provider: routing[region],
          userId,
          now,
        });
      }
    });
    academyGatewaysChanged();
    logger.info({ userId, routing }, "Payment gateways chosen per region");
    return await getSettings();
  }

  return {
    getSettings,
    connectPayGlocal,
    checkPayGlocal,
    disconnectPayGlocal,
    saveRouting,
  };
}
