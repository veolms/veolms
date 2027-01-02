import type {
  LearnerOrderRefund,
  RefundRequestStatus,
} from "@veolms/contracts";
import type { DatabaseExecutor as Executor } from "@veolms/database";

import * as paymentRepo from "../payments/payment.repository.ts";
import { isManualTransferProvider } from "./outside-refund.ts";
import {
  REFUND_REASON_MESSAGES,
  evaluateRefundEligibility,
  isRefundOffered,
  needsPlaybackReview,
  type RefundEligibility,
} from "./refund-eligibility.ts";
import * as emiRepo from "../emi/emi.repository.ts";
import * as eligibilityRepo from "./refund-eligibility.repository.ts";

export interface OrderRefundAssessment {
  orderId: string;
  eligibility: RefundEligibility;
  /**
   * The request already made, if it still stands. An approved request
   * whose refund then failed at the gateway (the order still paid, no
   * refund under way) does not: the learner may ask again, and that
   * request (`retryRequestId`) is used for it.
   */
  requestStatus: RefundRequestStatus | null;
  retryRequestId: string | null;
  manualTransfer: boolean;
  /**
   * The buyer has asked a refund of the same course before: an eligible
   * request goes to staff instead of being refunded at once.
   */
  repeatRefund: boolean;
  /**
   * The server saw much more of the purchase played or opened than the
   * learner's progress reports: staff decide this one too.
   */
  playbackReview: boolean;
}

export interface RefundEligibilityService {
  /**
   * The refund option of each of these orders that has one: the user's
   * own paid purchases with something to return. Others are left out.
   */
  assessOrders(
    userId: string,
    orderIds: readonly string[],
  ): Promise<Map<string, OrderRefundAssessment>>;
}

export function toLearnerOrderRefund(
  assessment: OrderRefundAssessment,
): LearnerOrderRefund {
  return {
    eligible: assessment.eligibility.eligible,
    reasons: assessment.eligibility.reasons.map(
      (reason) => REFUND_REASON_MESSAGES[reason],
    ),
    requestStatus: assessment.requestStatus,
    manualTransfer: assessment.manualTransfer,
    ...(assessment.repeatRefund || assessment.playbackReview
      ? { staffReview: true as const }
      : {}),
  };
}

export function createRefundEligibilityService({
  database,
  now = () => new Date(),
}: {
  database: Executor;
  now?: () => Date;
}): RefundEligibilityService {
  async function assessOrders(
    userId: string,
    orderIds: readonly string[],
  ): Promise<Map<string, OrderRefundAssessment>> {
    const assessments = new Map<string, OrderRefundAssessment>();
    const orders = (
      await eligibilityRepo.listOrdersForRefund(database, userId, orderIds)
    ).filter((order) =>
      isRefundOffered({
        status: order.status,
        totalAmount: order.total_amount,
        paidAt: order.paid_at,
      }),
    );
    if (orders.length === 0) return assessments;

    const ids = orders.map((order) => order.id);
    // An EMI is judged with its plan: 30 days and what was watched count
    // from EMI 1, not again for each one.
    const firstOfPlan = new Map(
      (await emiRepo.listPlanFirstOrders(database, ids)).map((row) => [
        row.order_id,
        row,
      ]),
    );
    const judgedAs = (orderId: string) =>
      firstOfPlan.get(orderId)?.first_id ?? orderId;
    const judged = [...new Set(ids.map(judgedAs))];
    const [
      totals,
      quizTotals,
      requests,
      payments,
      liveRefunds,
      transferSentAt,
      credited,
      repeats,
    ] = await Promise.all([
      eligibilityRepo.getOrderWatchTotals(database, userId, judged),
      eligibilityRepo.getOrderQuizTotals(database, userId, judged),
      eligibilityRepo.listRefundRequestStatuses(database, ids),
      paymentRepo.listPaymentProvidersByOrderIds(database, ids),
      eligibilityRepo.listOrdersWithLiveRefund(database, ids),
      eligibilityRepo.listTransferSentAt(database, judged),
      eligibilityRepo.listOrdersCreditedToUpgrade(database, ids),
      eligibilityRepo.listRepeatRefundOrders(database, ids),
    ]);
    // The paid lines together, and each paid line on its own.
    const totalsByOrder = new Map(
      totals
        .filter((row) => row.orderItemId === null)
        .map((row) => [row.orderId, row]),
    );
    const linesByOrder = new Map<string, typeof totals>();
    for (const row of totals) {
      if (row.orderItemId === null) continue;
      linesByOrder.set(row.orderId, [
        ...(linesByOrder.get(row.orderId) ?? []),
        row,
      ]);
    }
    const quizzesByOrder = new Map<string, typeof quizTotals>();
    for (const row of quizTotals) {
      quizzesByOrder.set(row.orderId, [
        ...(quizzesByOrder.get(row.orderId) ?? []),
        row,
      ]);
    }
    const requestByOrder = new Map(requests.map((row) => [row.order_id, row]));
    const manual = new Set(
      payments
        .filter((payment) => isManualTransferProvider(payment.gateway_provider))
        .map((payment) => payment.order_id),
    );

    const at = now();
    for (const order of orders) {
      const basis = judgedAs(order.id);
      const totals = totalsByOrder.get(basis);
      const lines = linesByOrder.get(basis) ?? [];
      const passes = quizzesByOrder.get(basis) ?? [];
      const request = requestByOrder.get(order.id);
      // Only offered orders get here, so the order is still paid.
      const refundFailed =
        request?.status === "approved" && !liveRefunds.has(order.id);
      assessments.set(order.id, {
        orderId: order.id,
        eligibility: evaluateRefundEligibility({
          paidAt:
            transferSentAt.get(basis) ??
            firstOfPlan.get(order.id)?.paid_at ??
            order.paid_at!,
          // A request made in time, whose refund the gateway then failed,
          // is judged as of when it was made: the gateway's failure must
          // not run it out of the 30 days.
          now: refundFailed ? new Date(request.created_at) : at,
          watchedSeconds: totals?.watchedSeconds ?? 0,
          courseSeconds: totals?.courseSeconds ?? 0,
          creditedToUpgrade: credited.has(order.id),
          lines,
          quizPasses: passes,
        }),
        requestStatus:
          request && !refundFailed
            ? (request.status as RefundRequestStatus)
            : null,
        retryRequestId: refundFailed ? request.id : null,
        manualTransfer: manual.has(order.id),
        repeatRefund: repeats.has(order.id),
        // Asked again after a refund the gateway failed as well: the course
        // stayed open meanwhile, and what was played since is not what the
        // first request was decided on.
        playbackReview: [...(totals ? [totals] : []), ...lines].some(
          needsPlaybackReview,
        ),
      });
    }
    return assessments;
  }

  return { assessOrders };
}
