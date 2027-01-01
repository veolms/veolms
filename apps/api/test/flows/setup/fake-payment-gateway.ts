import crypto from "node:crypto";

import { AppError } from "@veolms/api-core";

import type {
  CreateGatewayRefundInput,
  GatewayEmiBank,
  GatewayOrderStatus,
  GatewayPaymentDetails,
  GatewayRefundDetails,
  GatewayRefundOutput,
  NormalizedPaymentEvent,
  PaymentGateway,
  PaymentGateways,
} from "@veolms/contracts";

/** The rate the fake gateway settles a payment in another currency at. */
export const FAKE_RUPEES_PER_UNIT = 88;

interface FakeOrder {
  gatewayOrderId: string;
  amount: number;
  currency: string;
  payments: GatewayPaymentDetails[];
}

/**
 * Stands in for Razorpay. It keeps the orders the API creates in memory and
 * lets a test play the buyer: `pay` is the buyer completing the gateway's
 * window, and it returns what the widget hands back to the web app
 * (payment id and signature). The signature is a real HMAC, so a forged one
 * is refused exactly as Razorpay's would be.
 */
export class FakePaymentGateway implements PaymentGateway {
  readonly providerName = "razorpay" as const;
  readonly #secret = crypto.randomBytes(16).toString("hex");
  readonly #orders = new Map<string, FakeOrder>();
  readonly #payments = new Map<string, GatewayPaymentDetails>();
  readonly #refunds = new Map<string, GatewayRefundDetails>();
  #next = 0;
  // Gateway ids are unique for good, as real ones are, not only within a run.
  readonly #run = crypto.randomBytes(4).toString("hex");

  /** Every order the API asked the gateway to create, oldest first. */
  get orders(): readonly FakeOrder[] {
    return [...this.#orders.values()];
  }

  sign(gatewayOrderId: string, gatewayPaymentId: string): string {
    return crypto
      .createHmac("sha256", this.#secret)
      .update(`${gatewayOrderId}|${gatewayPaymentId}`)
      .digest("hex");
  }

  /** The buyer pays a gateway order, in full, successfully. */
  pay(
    gatewayOrderId: string,
    emi?: GatewayPaymentDetails["emi"],
  ): {
    gatewayPaymentId: string;
    gatewaySignature: string;
  } {
    const order = this.#order(gatewayOrderId);
    const payment: GatewayPaymentDetails = {
      gatewayPaymentId: `pay_flow_${this.#run}_${++this.#next}`,
      gatewayOrderId,
      amount: order.amount,
      currency: order.currency,
      // Razorpay settles in rupees and says for how much on a payment in
      // another currency; here at ₹88 to the dollar.
      ...(order.currency === "INR"
        ? {}
        : {
            settlementAmount: order.amount * FAKE_RUPEES_PER_UNIT,
            settlementCurrency: "INR",
          }),
      status: "captured",
      captured: true,
      method: emi ? "emi" : order.currency === "INR" ? "upi" : "card",
      ...(emi ? { emi } : {}),
    };
    order.payments.push(payment);
    this.#payments.set(payment.gatewayPaymentId, payment);
    return {
      gatewayPaymentId: payment.gatewayPaymentId,
      gatewaySignature: this.sign(gatewayOrderId, payment.gatewayPaymentId),
    };
  }

  /** The buyer's payment is declined by their bank. */
  decline(gatewayOrderId: string): { gatewayPaymentId: string } {
    const order = this.#order(gatewayOrderId);
    const payment: GatewayPaymentDetails = {
      gatewayPaymentId: `pay_flow_${this.#run}_${++this.#next}`,
      gatewayOrderId,
      amount: order.amount,
      currency: order.currency,
      status: "failed",
      captured: false,
      method: "card",
      errorCode: "BAD_REQUEST_ERROR",
      errorDescription: "Payment declined by the bank",
    };
    order.payments.push(payment);
    this.#payments.set(payment.gatewayPaymentId, payment);
    return { gatewayPaymentId: payment.gatewayPaymentId };
  }

  #order(gatewayOrderId: string): FakeOrder {
    const order = this.#orders.get(gatewayOrderId);
    if (!order) throw new Error(`No fake gateway order ${gatewayOrderId}`);
    return order;
  }

  async createOrder(input: { amount: number; currency: string }) {
    const gatewayOrderId = `order_flow_${this.#run}_${++this.#next}`;
    this.#orders.set(gatewayOrderId, {
      gatewayOrderId,
      amount: input.amount,
      currency: input.currency,
      payments: [],
    });
    return {
      provider: this.providerName,
      gatewayOrderId,
      amount: input.amount,
      currency: input.currency,
      keyId: "rzp_test_flow",
    };
  }

  checkoutUrl(): undefined {
    return undefined;
  }

  /** One bank, from ₹3,000 up, so cheaper test courses offer no EMI. */
  async listEmiPlans(): Promise<GatewayEmiBank[]> {
    return [
      {
        code: "HDFC",
        name: "HDFC Bank",
        type: "credit",
        plans: [3, 6].map((months) => ({
          months,
          annualRate: 13,
          minAmount: 300_000,
        })),
      },
    ];
  }

  async fetchOrder(gatewayOrderId: string): Promise<GatewayOrderStatus> {
    const order = this.#order(gatewayOrderId);
    const paid = order.payments.some((p) => p.status === "captured");
    return {
      gatewayOrderId,
      amount: order.amount,
      currency: order.currency,
      status: paid ? "paid" : order.payments.length ? "attempted" : "created",
    };
  }

  async fetchOrderPayments(gatewayOrderId: string) {
    return [...this.#order(gatewayOrderId).payments];
  }

  verifyPaymentSignature(input: {
    gatewayOrderId: string;
    gatewayPaymentId: string;
    gatewaySignature?: string;
  }): boolean {
    if (!input.gatewaySignature) return false;
    const expected = this.sign(input.gatewayOrderId, input.gatewayPaymentId);
    return (
      expected.length === input.gatewaySignature.length &&
      crypto.timingSafeEqual(
        Buffer.from(expected),
        Buffer.from(input.gatewaySignature),
      )
    );
  }

  async getPayment(gatewayPaymentId: string) {
    const payment = this.#payments.get(gatewayPaymentId);
    if (!payment)
      throw new Error(`No fake gateway payment ${gatewayPaymentId}`);
    // As the gateways report it: what has been refunded or is being refunded.
    const amountRefunded = this.refundsOf(gatewayPaymentId)
      .filter((refund) => refund.status !== "failed")
      .reduce((sum, refund) => sum + refund.amount, 0);
    return { ...payment, amountRefunded };
  }

  readonly #refundOutcomes: ("lost" | "pending" | "unclear")[] = [];
  readonly #refundIdsByKey = new Map<string, string>();

  /**
   * How the next refund goes, instead of settling at once: "lost", made
   * but its answer never arrives (a timeout); "pending", settled later;
   * "unclear", refused with a 409 that does not say whether a refund was
   * made (none is).
   */
  nextRefund(outcome: "lost" | "pending" | "unclear"): void {
    this.#refundOutcomes.push(outcome);
  }

  /** A pending refund the gateway later completes: the money is sent. */
  settleRefund(gatewayRefundId: string): void {
    const refund = this.#refunds.get(gatewayRefundId);
    if (refund)
      this.#refunds.set(gatewayRefundId, { ...refund, status: "processed" });
  }

  /** A refund the gateway later reports as failed: its money stays paid. */
  failRefund(gatewayRefundId: string): void {
    const refund = this.#refunds.get(gatewayRefundId);
    if (refund)
      this.#refunds.set(gatewayRefundId, { ...refund, status: "failed" });
  }

  /**
   * Refunds settle at once, as Razorpay's usually do. The gateway refuses
   * more than is left of the payment, as Razorpay's does, and hands back
   * the same refund for a key it has seen.
   */
  async refundPayment(
    input: CreateGatewayRefundInput,
  ): Promise<GatewayRefundOutput> {
    const output = (refund: GatewayRefundDetails): GatewayRefundOutput => ({
      gatewayRefundId: refund.gatewayRefundId,
      amount: refund.amount,
      currency: refund.currency,
      status: refund.status,
    });
    const seen = input.idempotencyKey
      ? this.#refundIdsByKey.get(input.idempotencyKey)
      : undefined;
    if (seen) return output(this.#refunds.get(seen)!);

    const payment = this.#payments.get(input.gatewayPaymentId);
    if (!payment || !payment.captured) {
      throw new Error(`No captured payment ${input.gatewayPaymentId}`);
    }
    const refunded = this.refundsOf(input.gatewayPaymentId)
      .filter((refund) => refund.status !== "failed")
      .reduce((sum, refund) => sum + refund.amount, 0);
    if (input.amount > payment.amount - refunded) {
      throw new Error(
        `Refund of ${input.amount} exceeds what is left of ${input.gatewayPaymentId}`,
      );
    }
    const outcome = this.#refundOutcomes.shift();
    if (outcome === "unclear") {
      throw new AppError(409, "PAYMENT_GATEWAY_ERROR", "Conflict");
    }
    const refund: GatewayRefundDetails = {
      gatewayRefundId: `rfnd_flow_${this.#run}_${++this.#next}`,
      gatewayPaymentId: input.gatewayPaymentId,
      amount: input.amount,
      currency: input.currency,
      status: outcome === "pending" ? "pending" : "processed",
    };
    this.#refunds.set(refund.gatewayRefundId, refund);
    if (input.idempotencyKey) {
      this.#refundIdsByKey.set(input.idempotencyKey, refund.gatewayRefundId);
    }
    if (outcome === "lost") {
      throw new Error("Gateway timed out (the refund was made)");
    }
    return output(refund);
  }

  async fetchRefund(gatewayRefundId: string): Promise<GatewayRefundDetails> {
    const refund = this.#refunds.get(gatewayRefundId);
    if (!refund) throw new Error(`No fake gateway refund ${gatewayRefundId}`);
    return { ...refund };
  }

  /** The refunds the API made of a payment, oldest first. */
  refundsOf(gatewayPaymentId: string): GatewayRefundDetails[] {
    return [...this.#refunds.values()].filter(
      (refund) => refund.gatewayPaymentId === gatewayPaymentId,
    );
  }

  /** A webhook delivery is "signed" when it carries this run's secret. */
  webhookSignatureFor(rawBody: string): string {
    return crypto
      .createHmac("sha256", this.#secret)
      .update(rawBody)
      .digest("hex");
  }

  verifyWebhookSignature(
    rawBody: string | Uint8Array,
    headers: Record<string, string | undefined>,
  ): boolean {
    const body =
      typeof rawBody === "string" ? rawBody : Buffer.from(rawBody).toString();
    return headers["x-razorpay-signature"] === this.webhookSignatureFor(body);
  }

  webhookEventId(headers: Record<string, string | undefined>) {
    return headers["x-razorpay-event-id"];
  }

  /**
   * Payloads are `{ event: "payment.captured", gatewayPaymentId }`, or
   * `{ event: "refund.processed", gatewayRefundId }` for a refund the
   * gateway completed after accepting it (as Dodo Payments reports them).
   */
  normalizeWebhookEvent(
    rawPayload: unknown,
    eventId?: string,
  ): NormalizedPaymentEvent {
    const payload = rawPayload as {
      event: string;
      gatewayPaymentId?: string;
      gatewayRefundId?: string;
    };
    if (payload.event === "refund.processed" && payload.gatewayRefundId) {
      const refund = this.#refunds.get(payload.gatewayRefundId);
      return {
        eventId: eventId ?? `evt_flow_${this.#run}_${++this.#next}`,
        eventType: "refund.succeeded",
        provider: this.providerName,
        gatewayPaymentId: refund?.gatewayPaymentId,
        gatewayRefundId: payload.gatewayRefundId,
        amount: refund?.amount,
        currency: refund?.currency,
        rawPayload,
        occurredAt: new Date().toISOString(),
      };
    }
    const payment = this.#payments.get(payload.gatewayPaymentId ?? "");
    const eventType =
      payload.event === "payment.captured"
        ? "payment.succeeded"
        : payload.event === "payment.failed"
          ? "payment.failed"
          : "ignored";
    return {
      eventId: eventId ?? `evt_flow_${this.#run}_${++this.#next}`,
      eventType,
      provider: this.providerName,
      gatewayOrderId: payment?.gatewayOrderId,
      gatewayPaymentId: payload.gatewayPaymentId,
      amount: payment?.amount,
      currency: payment?.currency,
      // Razorpay's webhook names the method, never the EMI plan.
      ...(payment?.method ? { paymentMethod: { method: payment.method } } : {}),
      // As Razorpay's webhook names what a payment in another currency
      // settles for.
      ...(payment?.settlementAmount != null && payment.settlementCurrency
        ? {
            settlementAmount: payment.settlementAmount,
            settlementCurrency: payment.settlementCurrency,
          }
        : {}),
      rawPayload,
      occurredAt: new Date().toISOString(),
    };
  }
}

export function fakePaymentGateways(
  gateway: FakePaymentGateway,
): PaymentGateways {
  return {
    primary: gateway,
    all: [gateway],
    get: (provider) =>
      provider === gateway.providerName ? gateway : undefined,
    forCountry: () => gateway,
  };
}
