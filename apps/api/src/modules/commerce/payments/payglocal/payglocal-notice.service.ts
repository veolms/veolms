import type { PaymentGateways } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import { isPayGlocalTxnId } from "@veolms/services/payment";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";
import { z } from "zod";
import { AppError } from "../../../../lib/errors.ts";
import { toClientGatewayError } from "../../shared/commerce.errors.ts";
import { createExtraPaymentRefundService } from "../extra-payment-refund.service.ts";
import { createGatewayPaymentCheck } from "../gateway-payment-check.ts";
import { isPayGlocalWebhookSecret } from "../gateways/academy-gateways.ts";
import { createPaymentReconciliationService } from "../payment-reconciliation.service.ts";
import * as paymentRepo from "../payment.repository.ts";

const uuidSchema = z.uuid();

export interface PayGlocalNoticeService {
  receiveNotice(secret: string, body: unknown): Promise<void>;
  returnAddress(orderId: string | undefined): string;
}

/**
 * PayGlocal's payment notices carry no signature, so a notice is only ever a
 * reason to ask: PayGlocal's status call, signed with our key, decides. The
 * secret in the address keeps strangers from having us ask; a forged notice
 * from someone who has it still changes nothing.
 */
export function createPayGlocalNoticeService({
  database,
  paymentGateways,
  logger,
  webUrl,
}: {
  database: Kysely<Database>;
  paymentGateways: PaymentGateways;
  logger: FastifyBaseLogger;
  webUrl: string;
}): PayGlocalNoticeService {
  const log = logger.child({ job: "payglocal-notice" });
  const checkGatewayPayment = createGatewayPaymentCheck({
    database,
    paymentGateways,
    reconciliation: createPaymentReconciliationService({ database }),
    extraPaymentRefunds: createExtraPaymentRefundService({
      database,
      paymentGateways,
      logger,
    }),
    log,
  });

  async function receiveNotice(secret: string, body: unknown): Promise<void> {
    if (!(await isPayGlocalWebhookSecret(secret))) {
      throw new AppError(404, "NOT_FOUND", "Not found");
    }
    const txnId =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)["merchantTxnId"]
        : undefined;
    // Not one of ours (a payment link, another site on the same account).
    if (!isPayGlocalTxnId(txnId)) return;

    const payment = await paymentRepo.findPaymentByGatewayOrderId(
      database,
      txnId,
    );
    if (
      !payment ||
      payment.gateway_provider !== "payglocal" ||
      payment.status === "captured" ||
      payment.status === "refunded"
    ) {
      return;
    }
    await paymentGateways.ready?.();
    // A failure answers with an error, so that the notice is sent again; the
    // recovery cycle asks in any case.
    await checkGatewayPayment(payment).catch((err: unknown) => {
      throw toClientGatewayError(err);
    });
  }

  /**
   * Where the buyer goes next: this site's own page for the order, which
   * asks what became of it. Nothing PayGlocal's page sent along is used.
   */
  function returnAddress(orderId: string | undefined): string {
    const path = uuidSchema.safeParse(orderId).success
      ? `/payment/${orderId!.toLowerCase()}`
      : "/purchase-history";
    return new URL(path, webUrl).toString();
  }

  return { receiveNotice, returnAddress };
}
