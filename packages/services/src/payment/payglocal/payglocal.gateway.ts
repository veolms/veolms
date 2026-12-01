import crypto from "node:crypto";
import {
  minorUnitsPerMajor,
  type CreateGatewayOrderInput,
  type CreateGatewayRefundInput,
  type GatewayOrderOutput,
  type GatewayOrderStatus,
  type GatewayPaymentDetails,
  type GatewayRefundDetails,
  type GatewayRefundOutput,
  type GatewayWebhookHeaders,
  type NormalizedPaymentEvent,
  type PaymentGateway,
  type PaymentStatus,
  type RefundStatus,
  type VerifyGatewayPaymentInput,
} from "@veolms/contracts";
import { AppError } from "@veolms/api-core";
import {
  sealPayload,
  signRequest,
  type PayGlocalKeys,
} from "./payglocal.crypto.ts";

export type PayGlocalMode = "test" | "live";

/** One set of PayGlocal credentials the academy has connected. */
export interface PayGlocalAccount extends PayGlocalKeys {
  /** Six hex characters; every id made under these credentials starts with them. */
  ref: string;
  mode: PayGlocalMode;
  /** This API's public address (with `/v1`), where PayGlocal sends the buyer back to. */
  apiBaseUrl: string;
}

export interface PayGlocalGatewayConfig {
  /** The credentials new payments are made with, if any are connected. */
  active?: PayGlocalAccount;
  /** Earlier credentials: only for payments that were made with them. */
  retired?: readonly PayGlocalAccount[];
  /** Other API addresses than PayGlocal's own (a test's stand-in). */
  baseUrls?: Partial<Record<PayGlocalMode, string | undefined>>;
}

/**
 * PayGlocal's API. Its API reference names https://api.payglocal.in for
 * production; every plugin it ships uses the address here, and both answer.
 * PAYGLOCAL_API_URL_LIVE sets another.
 */
const API_URLS: Record<PayGlocalMode, string> = {
  test: "https://api.uat.payglocal.in",
  live: "https://api.prod.payglocal.in",
};

/**
 * Where PayGlocal's payment pages are: on payglocal.com for the live system
 * and on pygcl.com for the test one. Its documentation names neither.
 */
const PAGE_DOMAINS = ["payglocal.in", "payglocal.com", "pygcl.com"] as const;

/** Upper bound for any single PayGlocal API call. */
const REQUEST_TIMEOUT_MS = 15_000;
/** Joins a payment's id to the id of a refund made of it. */
const ID_SEPARATOR = ":";
const REF_LENGTH = 6;
/** PayGlocal takes 4 to 50 letters and digits; ours are 32. */
const TXN_ID = /^[0-9a-f]{32}$/u;

/** The reason PayGlocal gives for an id it does not know. */
const UNKNOWN_TRANSACTION = "GL-400-999";

/** The one state in which PayGlocal has the buyer's money for us. */
const PAID_STATE = "SENT_FOR_CAPTURE";
/**
 * States a payment ends in without the money. CONDITIONAL_DECLINE is one,
 * although PayGlocal may still complete a few of them later; that money is
 * found by the same checks as any other. A state in neither list is taken
 * as still under way: never paid, never over.
 */
const UNPAID_STATES: ReadonlySet<string> = new Set([
  "ABANDONED",
  "ISSUER_DECLINE",
  "CUSTOMER_CANCELLED",
  "AUTHENTICATION_TIMEOUT",
  "GENERAL_DECLINE",
  "GENERIC_DECLINE",
  "CONDITIONAL_DECLINE",
  "REQUEST_ERROR",
  "SYSTEM_ERROR",
  "CONFIG_ERROR",
]);

interface PayGlocalReply {
  gid?: string | null;
  status?: string | null;
  message?: string | null;
  reasonCode?: string | null;
  data?: Record<string, unknown> | null;
}

interface PayGlocalStatus {
  txnId: string;
  gid: string;
  state: string;
  data: Record<string, unknown>;
}

/** What the API answered and how: no body for an answer that is not JSON. */
interface RawReply {
  httpStatus: number;
  body: PayGlocalReply | null;
}

function gatewayError(status: number, message: string): AppError {
  return new AppError(status, "PAYMENT_GATEWAY_ERROR", message);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isOk(httpStatus: number): boolean {
  return httpStatus >= 200 && httpStatus <= 299;
}

function isAuthRefusal(httpStatus: number): boolean {
  return httpStatus === 401 || httpStatus === 403;
}

/**
 * PayGlocal has no transaction of this id. Its test system answers 420 with
 * GL-400-001, the code of credentials it does not accept; its documentation
 * names GL-400-999. Only the answer's own words tell the two apart.
 */
function isUnknownTransaction({ httpStatus, body }: RawReply): boolean {
  return (
    httpStatus === 404 ||
    (httpStatus >= 400 &&
      httpStatus < 500 &&
      !isAuthRefusal(httpStatus) &&
      (body?.reasonCode === UNKNOWN_TRANSACTION ||
        /^transaction not found\.?$/iu.test(text(body?.message) ?? "")))
  );
}

/**
 * A failed question asked before a refund is sent: the refund is not refused
 * by it, it is asked for again. Credentials that were not accepted stay
 * what they are.
 */
function asUnknown(err: unknown): never {
  if (
    err instanceof AppError &&
    err.statusCode < 500 &&
    !isAuthRefusal(err.statusCode)
  ) {
    throw gatewayError(502, err.message);
  }
  throw err;
}

/** The status a refusal is passed on with: only ever an error's. */
function errorStatus(httpStatus: number): number {
  return httpStatus >= 400 && httpStatus <= 599 ? httpStatus : 502;
}

/**
 * PayGlocal. The buyer pays on PayGlocal's own page and is sent back to us;
 * nothing the page, the buyer's browser or a webhook says is taken as proof.
 * The only proof of a payment is our own signed status call, for our own
 * transaction id, with the amount and currency the order has.
 *
 * Its gateway order is one PayGlocal transaction under an id of ours, and
 * the payment made in it goes by that same id: a transaction takes one
 * payment, and one that has ended cannot be paid again (`SINGLE_USE_ORDER_PROVIDERS`).
 * The id starts with the reference of the credentials it was made with, so
 * a payment is always asked about and refunded with those, whichever are
 * connected now.
 *
 * The page's address comes with the transaction and cannot be worked out
 * from its id; it is kept as the payment's `keyId`.
 */
export class PayGlocalPaymentGateway implements PaymentGateway {
  readonly providerName = "payglocal" as const;
  private readonly active: PayGlocalAccount | undefined;
  private readonly accounts: ReadonlyMap<string, PayGlocalAccount>;
  private readonly baseUrls: Record<PayGlocalMode, string>;

  constructor(config: PayGlocalGatewayConfig) {
    this.active = config.active;
    this.accounts = new Map(
      [
        ...(config.retired ?? []),
        ...(config.active ? [config.active] : []),
      ].map((account) => [account.ref, account]),
    );
    this.baseUrls = {
      test: (config.baseUrls?.test || API_URLS.test).replace(/\/+$/u, ""),
      live: (config.baseUrls?.live || API_URLS.live).replace(/\/+$/u, ""),
    };
  }

  /** The mode of the credentials new payments are made with. */
  get activeMode(): PayGlocalMode | undefined {
    return this.active?.mode;
  }

  /** The credentials an id of ours was made with. */
  private accountFor(txnId: string): PayGlocalAccount {
    const account = TXN_ID.test(txnId)
      ? this.accounts.get(txnId.slice(0, REF_LENGTH))
      : undefined;
    if (!account) {
      throw gatewayError(
        503,
        "The PayGlocal account this payment was made with is not set up.",
      );
    }
    return account;
  }

  private async send(
    account: PayGlocalAccount,
    path: string,
    payload?: unknown,
  ): Promise<RawReply> {
    const body =
      payload === undefined ? undefined : await sealPayload(payload, account);
    const token = await signRequest(body ?? path, account);
    let response: Response;
    let raw: string;
    try {
      response = await fetch(`${this.baseUrls[account.mode]}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "x-gl-token-external": token,
          "Content-Type": "text/plain",
          Accept: "application/json",
        },
        ...(body === undefined ? {} : { body }),
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      raw = await response.text();
    } catch (err) {
      // As for the other gateways: the outcome is unknown, so both are 5xx
      // and never a definite refusal.
      const error =
        (err as Error)?.name === "TimeoutError"
          ? gatewayError(504, "Payment gateway request timed out")
          : gatewayError(502, "Payment gateway could not be reached");
      error.cause = err;
      throw error;
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Not JSON (an error page in front of PayGlocal): no body.
    }
    return {
      httpStatus: response.status,
      body:
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as PayGlocalReply)
          : null,
    };
  }

  private async request(
    account: PayGlocalAccount,
    path: string,
    payload?: unknown,
  ): Promise<PayGlocalReply> {
    const { httpStatus, body } = await this.send(account, path, payload);
    if (!isOk(httpStatus)) {
      throw gatewayError(errorStatus(httpStatus), describeRefusal(body));
    }
    if (!body) {
      throw gatewayError(502, "PayGlocal's answer could not be read");
    }
    return body;
  }

  async createOrder(
    input: CreateGatewayOrderInput,
  ): Promise<GatewayOrderOutput> {
    const account = this.active;
    if (!account) throw gatewayError(503, "PayGlocal is not connected.");
    const currency = input.currency.toUpperCase();
    const txnId = newTxnId(account);
    const [firstName, lastName] = splitName(input.customer.name);
    const reply = await this.request(
      account,
      "/gl/v1/payments/initiate/paycollect",
      {
        // Both, as PayGlocal's pages differ on which of the two a
        // transaction can be looked up by.
        merchantTxnId: txnId,
        merchantUniqueId: txnId,
        paymentData: {
          totalAmount: toDecimalAmount(input.amount, currency),
          txnCurrency: currency,
          billingData: {
            firstName,
            ...(lastName ? { lastName } : {}),
            ...(input.customer.email ? { emailId: input.customer.email } : {}),
          },
        },
        merchantCallbackURL: `${account.apiBaseUrl}/payments/return/payglocal/${encodeURIComponent(input.orderId)}`,
      },
    );
    const echoed = text(reply.data?.["merchantTxnId"]);
    if (echoed !== null && echoed !== txnId) {
      throw gatewayError(502, "PayGlocal answered for another transaction");
    }
    const pageUrl = this.paymentPageUrl(account, reply.data?.["redirectUrl"]);

    return {
      provider: this.providerName,
      gatewayOrderId: txnId,
      amount: input.amount,
      currency,
      keyId: pageUrl,
      checkoutUrl: pageUrl,
      notes: input.notes,
    };
  }

  /** Buyers are only ever sent to a secure page of PayGlocal's. */
  private paymentPageUrl(account: PayGlocalAccount, value: unknown): string {
    const given = text(value);
    const url = given && URL.canParse(given) ? new URL(given) : null;
    const trusted =
      url !== null &&
      url.username === "" &&
      ((url.protocol === "https:" &&
        PAGE_DOMAINS.some(
          (domain) =>
            url.hostname === domain || url.hostname.endsWith(`.${domain}`),
        )) ||
        url.origin === new URL(this.baseUrls[account.mode]).origin);
    if (!trusted) {
      // The host alone: the address holds the buyer's token.
      throw gatewayError(
        502,
        url
          ? `PayGlocal's payment page is at an unknown address: ${url.protocol}//${url.hostname}`
          : "PayGlocal returned no payment page",
      );
    }
    return url.toString();
  }

  /** The page's address is kept with the payment (see createOrder). */
  checkoutUrl(
    _gatewayOrderId: string,
    keyId?: string | null,
  ): string | undefined {
    return keyId ?? undefined;
  }

  private async fetchStatus(txnId: string): Promise<PayGlocalStatus> {
    const account = this.accountFor(txnId);
    const reply = await this.request(
      account,
      `/gl/v1/payments/${txnId}/status`,
    );
    return readStatus(reply, txnId);
  }

  async getPayment(gatewayPaymentId: string): Promise<GatewayPaymentDetails> {
    return toPaymentDetails(await this.fetchStatus(gatewayPaymentId));
  }

  async fetchOrder(gatewayOrderId: string): Promise<GatewayOrderStatus> {
    const payment = await this.getPayment(gatewayOrderId);
    return {
      gatewayOrderId,
      amount: payment.amount,
      currency: payment.currency,
      // Whether the buyer has begun to pay on the page is not told.
      status: payment.status === "captured" ? "paid" : "attempted",
    };
  }

  async fetchOrderPayments(
    gatewayOrderId: string,
  ): Promise<GatewayPaymentDetails[]> {
    return [await this.getPayment(gatewayOrderId)];
  }

  /**
   * The return from PayGlocal's page is not taken as a report of anything,
   * so there is no signature to check: the payment counts once it is asked
   * for with our key (getPayment).
   */
  verifyPaymentSignature(_input: VerifyGatewayPaymentInput): boolean {
    return true;
  }

  /**
   * The refund's id is made from the caller's key, so asking again is asking
   * for the same refund. It is looked for before it is sent: PayGlocal does
   * not say what it does with an id it has seen.
   */
  async refundPayment(
    input: CreateGatewayRefundInput,
  ): Promise<GatewayRefundOutput> {
    const txnId = input.gatewayPaymentId;
    const account = this.accountFor(txnId);
    const currency = input.currency.toUpperCase();
    const refundTxnId = refundIdFor(account, txnId, input.idempotencyKey);
    const answer = (status: RefundStatus): GatewayRefundOutput => ({
      gatewayRefundId: joinRefundId(txnId, refundTxnId),
      amount: input.amount,
      currency,
      status,
    });

    const made = await this.lookUpRefund(account, refundTxnId).catch(asUnknown);
    if (made) {
      const status = toRefundStatus(made.state);
      if (status === "failed") {
        throw gatewayError(422, "PayGlocal did not make this refund");
      }
      return answer(status);
    }

    const payment = await this.fetchStatus(txnId).catch(asUnknown);
    if (payment.state !== PAID_STATE) {
      // Not a refusal of PayGlocal's: what it has done is not known.
      throw gatewayError(409, "The payment is not in a state to refund");
    }
    const paid = toPaymentDetails(payment);
    if (paid.currency !== currency || input.amount > paid.amount) {
      throw gatewayError(422, "The refund does not match the payment");
    }

    const { httpStatus, body } = await this.send(
      account,
      `/gl/v1/payments/${encodeURIComponent(payment.gid)}/refund`,
      {
        merchantTxnId: refundTxnId,
        ...(input.amount === paid.amount
          ? { refundType: "F" }
          : {
              refundType: "P",
              paymentData: {
                totalAmount: toDecimalAmount(input.amount, currency),
                txnCurrency: currency,
              },
            }),
      },
    );
    // A refusal can be of an id an earlier, unanswered try has used, so it
    // does not prove that no refund was made: only credentials that were not
    // accepted do. The refund is looked for again later (findRefund).
    if (!isOk(httpStatus)) {
      throw gatewayError(
        httpStatus >= 400 && httpStatus < 500 && !isAuthRefusal(httpStatus)
          ? 409
          : errorStatus(httpStatus),
        describeRefusal(body),
      );
    }
    const state = text(body?.data?.["status"]) ?? text(body?.status) ?? "";
    if (state === "REQUEST_ERROR") {
      throw gatewayError(409, describeRefusal(body));
    }
    if (state !== "SENT_FOR_REFUND") {
      throw gatewayError(502, "PayGlocal did not confirm the refund");
    }
    return answer("processed");
  }

  /** A refund of ours PayGlocal knows, or undefined when it says it does not. */
  private async lookUpRefund(
    account: PayGlocalAccount,
    refundTxnId: string,
  ): Promise<PayGlocalStatus | undefined> {
    const { httpStatus, body } = await this.send(
      account,
      `/gl/v1/payments/${refundTxnId}/status`,
    );
    if (isUnknownTransaction({ httpStatus, body })) return undefined;
    if (!isOk(httpStatus) || !body) {
      throw gatewayError(
        isOk(httpStatus) ? 502 : errorStatus(httpStatus),
        describeRefusal(body),
      );
    }
    return readStatus(body, refundTxnId);
  }

  async findRefund(input: {
    gatewayPaymentId: string;
    idempotencyKey: string;
  }): Promise<GatewayRefundDetails | undefined> {
    const account = this.accountFor(input.gatewayPaymentId);
    const refundTxnId = refundIdFor(
      account,
      input.gatewayPaymentId,
      input.idempotencyKey,
    );
    const refund = await this.lookUpRefund(account, refundTxnId);
    return refund && toRefundDetails(input.gatewayPaymentId, refund);
  }

  async fetchRefund(gatewayRefundId: string): Promise<GatewayRefundDetails> {
    const [txnId = "", refundTxnId = ""] = gatewayRefundId.split(ID_SEPARATOR);
    const account = this.accountFor(txnId);
    if (!TXN_ID.test(refundTxnId)) {
      throw gatewayError(404, "Not a PayGlocal refund id");
    }
    const refund = await this.lookUpRefund(account, refundTxnId);
    if (!refund) throw gatewayError(404, "PayGlocal does not know this refund");
    return toRefundDetails(txnId, refund);
  }

  /**
   * Whether credentials are accepted: the status of a transaction that does
   * not exist is asked for, which moves nothing. It proves the merchant id
   * and our private key; PayGlocal's public key is first proven by a
   * payment page opening.
   */
  async checkCredentials(
    account: PayGlocalAccount,
  ): Promise<"ok" | "rejected" | "unreachable"> {
    let reply: RawReply;
    try {
      reply = await this.send(
        account,
        `/gl/v1/payments/${newTxnId(account)}/status`,
      );
    } catch {
      return "unreachable";
    }
    if (isOk(reply.httpStatus) || isUnknownTransaction(reply)) {
      return reply.body ? "ok" : "unreachable";
    }
    return reply.body && reply.httpStatus < 500 && reply.httpStatus !== 429
      ? "rejected"
      : "unreachable";
  }

  /**
   * PayGlocal's payment webhooks are not signed, so none is ever accepted
   * as an event. What one says only has the payment asked about (the API's
   * PayGlocal notification route).
   */
  verifyWebhookSignature(): boolean {
    return false;
  }

  webhookEventId(_headers: GatewayWebhookHeaders): undefined {
    return undefined;
  }

  normalizeWebhookEvent(
    rawPayload: unknown,
    eventId?: string,
  ): NormalizedPaymentEvent {
    return {
      eventId: eventId ?? crypto.randomUUID(),
      eventType: "ignored",
      provider: this.providerName,
      rawPayload,
      occurredAt: new Date(),
    };
  }
}

/** A reference for newly connected credentials. */
export function newPayGlocalAccountRef(): string {
  return crypto.randomBytes(REF_LENGTH / 2).toString("hex");
}

/** Whether a value can be an id of ours (a webhook names one). */
export function isPayGlocalTxnId(value: unknown): value is string {
  return typeof value === "string" && TXN_ID.test(value);
}

function newTxnId(account: PayGlocalAccount): string {
  return `${account.ref}${crypto.randomBytes(13).toString("hex")}`;
}

function describeRefusal(body: PayGlocalReply | null): string {
  return (text(body?.message) ?? "PayGlocal refused the request").slice(0, 300);
}

/** A status reply, which must be about the transaction that was asked for. */
function readStatus(reply: PayGlocalReply, txnId: string): PayGlocalStatus {
  const data = reply.data ?? {};
  // The outer `gid` is a new one for every question; the transaction's own,
  // which a refund is made of, is in `data`.
  const gid = text(data["gid"]) ?? text(reply.gid);
  // Older replies keep the transaction's state in `data` alone.
  const state = text(data["status"]) ?? text(reply.status);
  if (text(data["merchantTxnId"]) !== txnId || !gid || !state) {
    throw gatewayError(502, "PayGlocal's answer is not about this payment");
  }
  return { txnId, gid, state: state.toUpperCase(), data };
}

function toPaymentDetails(status: PayGlocalStatus): GatewayPaymentDetails {
  const { data } = status;
  const paymentStatus = toPaymentStatus(status.state);
  // `txnCurrency` is what was paid in. Some ways to pay leave it out and
  // have only `Currency`; where that is the settlement's instead, it is not
  // the order's and the payment is kept for staff, never delivered.
  const currency = (
    text(data["txnCurrency"]) ??
    text(data["upiTxnCurrency"]) ??
    text(data["Currency"]) ??
    ""
  ).toUpperCase();
  const amount = fromDecimalAmount(
    data["Amount"] ?? data["upiTxnAmount"],
    currency,
  );
  if (
    paymentStatus === "captured" &&
    (amount === null || currency.length !== 3)
  ) {
    // Neither paid nor unpaid: it is asked about again.
    throw gatewayError(502, "PayGlocal's payment amount could not be read");
  }
  return {
    gatewayPaymentId: status.txnId,
    gatewayOrderId: status.txnId,
    amount: amount ?? 0,
    currency,
    status: paymentStatus,
    captured: paymentStatus === "captured",
    method: toMethod(text(data["payment-method"])),
    cardNetwork: text(data["CardBrand"]),
    errorCode: paymentStatus === "failed" ? status.state : null,
    errorDescription:
      paymentStatus === "failed" ? text(data["detailedMessage"]) : null,
  };
}

function toPaymentStatus(state: string): PaymentStatus {
  if (state === PAID_STATE) return "captured";
  return UNPAID_STATES.has(state) ? "failed" : "processing";
}

function toRefundStatus(state: string): RefundStatus {
  if (state === "SENT_FOR_REFUND") return "processed";
  return state === "REQUEST_ERROR" || state === "SYSTEM_ERROR"
    ? "failed"
    : "pending";
}

function joinRefundId(txnId: string, refundTxnId: string): string {
  return `${txnId}${ID_SEPARATOR}${refundTxnId}`;
}

function toRefundDetails(
  txnId: string,
  refund: PayGlocalStatus,
): GatewayRefundDetails {
  const currency = (
    text(refund.data["refundCurrency"]) ??
    text(refund.data["txnCurrency"]) ??
    ""
  ).toUpperCase();
  const amount = fromDecimalAmount(
    refund.data["refundAmount"] ?? refund.data["Amount"],
    currency,
  );
  if (amount === null || currency.length !== 3) {
    throw gatewayError(502, "PayGlocal's refund could not be read");
  }
  return {
    gatewayRefundId: joinRefundId(txnId, refund.txnId),
    gatewayPaymentId: txnId,
    amount,
    currency,
    status: toRefundStatus(refund.state),
  };
}

function toMethod(method: string | null): string | undefined {
  if (method === null) return undefined;
  if (method === "CARD") return "card";
  if (method === "INB") return "netbanking";
  return method.startsWith("UPI") ? "upi" : method.toLowerCase();
}

/** A refund's id: 32 hex characters, the same for the same key. */
function refundIdFor(
  account: PayGlocalAccount,
  txnId: string,
  idempotencyKey: string | undefined,
): string {
  return `${account.ref}${crypto
    .createHash("sha256")
    .update(`refund:${txnId}:${idempotencyKey ?? crypto.randomUUID()}`)
    .digest("hex")
    .slice(0, 32 - REF_LENGTH)}`;
}

function splitName(name: string): [first: string, last: string] {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  return [words[0] ?? "Student", words.slice(1).join(" ")];
}

/** Digits after the point in a currency's major unit (2 for INR and USD). */
function decimalPlaces(currency: string): number {
  return String(minorUnitsPerMajor(currency)).length - 1;
}

/** 4399 USD cents as "43.99". Worked out in digits, never in fractions. */
export function toDecimalAmount(minor: number, currency: string): string {
  if (!Number.isSafeInteger(minor) || minor <= 0) {
    throw gatewayError(422, "Invalid payment amount");
  }
  const places = decimalPlaces(currency);
  if (places === 0) return String(minor);
  const digits = String(minor).padStart(places + 1, "0");
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

/**
 * "43.99", "43.9900" or "100" in minor units; null for anything else,
 * including a fraction the currency does not have.
 */
export function fromDecimalAmount(
  value: unknown,
  currency: string,
): number | null {
  const given = typeof value === "number" ? String(value) : text(value);
  const match = given ? /^(\d{1,12})(?:\.(\d{1,8}))?$/u.exec(given) : null;
  if (!match) return null;
  const places = decimalPlaces(currency);
  const fraction = match[2] ?? "";
  if (/[1-9]/u.test(fraction.slice(places))) return null;
  const minor = Number(
    `${match[1]}${fraction.slice(0, places).padEnd(places, "0")}`,
  );
  return Number.isSafeInteger(minor) ? minor : null;
}
