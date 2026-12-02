import crypto from "node:crypto";
import type { Database, DatabaseExecutor as Executor } from "@veolms/database";
import type { Kysely } from "kysely";
import type {
  LearnerRefundRequest,
  RefundRequest,
  RefundRequestStatus,
  CreateStudentRefundRequest,
  ReviewRefundRequest,
  Refund,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { CommerceErrors } from "../shared/commerce.errors.ts";
import * as orderRepo from "../orders/order.repository.ts";
import * as paymentRepo from "../payments/payment.repository.ts";
import { isManualTransferProvider } from "./outside-refund.ts";
import * as refundRequestRepo from "./refund-request.repository.ts";
import {
  toLearnerRefundRequest,
  toRefundRequestContract,
} from "./refund.mapper.ts";
import type { RefundService } from "./refund.service.ts";
import {
  createRefundEligibilityService,
  toLearnerOrderRefund,
  type RefundEligibilityService,
} from "./refund-eligibility.service.ts";
import * as eligibilityRepo from "./refund-eligibility.repository.ts";
import { REFUND_REASON_MESSAGES } from "./refund-eligibility.ts";

export interface RefundRequestService {
  submitStudentRefundRequest(
    userId: string,
    orderId: string,
    request: CreateStudentRefundRequest,
  ): Promise<LearnerRefundRequest>;
  listStudentRefundRequests(userId: string): Promise<LearnerRefundRequest[]>;
  listAllRefundRequests(status?: RefundRequestStatus): Promise<RefundRequest[]>;
  reviewRefundRequest(
    adminUserId: string,
    requestId: string,
    request: ReviewRefundRequest,
  ): Promise<{ refundRequest: RefundRequest; refund?: Refund }>;
}

function requestAlreadyExists(status: string): AppError {
  return new AppError(
    409,
    "REFUND_REQUEST_ALREADY_EXISTS",
    `A refund request for this order is already ${status}.`,
  );
}

/** Kept as the reason of a request the learner gave none for. */
export const NO_REASON_GIVEN = "Requested from Purchase History";

/** Kept with a request that was not refunded at once, for who reviews it. */
const REPEAT_REFUND_NOTE =
  "The student has asked for a refund of this course before, on another order, so this one was not refunded automatically.";

/** Kept likewise, for a request decided on what the server saw played. */
const PLAYBACK_REVIEW_NOTE =
  "The student's reported progress is within the refund limits, but the server saw more of the course's videos played or opened than that, so this one was not refunded automatically.";

/** A refund's reason is kept to 500 characters, and the gateway is sent it. */
const REFUND_REASON_MAX = 480;

export function refundReason(text: string): string {
  return text.length <= REFUND_REASON_MAX
    ? text
    : `${text.slice(0, REFUND_REASON_MAX - 1)}…`;
}

/**
 * The idempotency key of a request's refund: the same for every try of one
 * attempt, so a refund whose outcome was lost (a gateway timeout) is resumed
 * rather than made twice; a new one after a refund of the order failed
 * outright, which a retry must not replay.
 */
export function refundRequestKey(
  requestId: string,
  failedRefunds: number,
): string {
  return `refund-request:${requestId}:${failedRefunds}`;
}

/** What the service writes to the server's log. */
export interface RefundRequestLog {
  error(details: object, message: string): void;
}

export function createRefundRequestService({
  database,
  refundService,
  refundEligibility = createRefundEligibilityService({ database }),
  log,
}: {
  database: Kysely<Database>;
  refundService: Pick<RefundService, "processRefund">;
  refundEligibility?: RefundEligibilityService;
  log?: RefundRequestLog;
}): RefundRequestService {
  async function refundKeyFor(requestId: string, orderId: string) {
    return refundRequestKey(
      requestId,
      await eligibilityRepo.countFailedRefunds(database, orderId),
    );
  }

  /** Of these orders, the ones paid by manual bank or UPI transfer. */
  async function ordersPaidByManualTransfer(
    orderIds: string[],
  ): Promise<Set<string>> {
    const payments = await paymentRepo.listPaymentProvidersByOrderIds(
      database,
      [...new Set(orderIds)],
    );
    return new Set(
      payments
        .filter((payment) => isManualTransferProvider(payment.gateway_provider))
        .map((payment) => payment.order_id),
    );
  }

  /**
   * A learner asks for their purchase back from Purchase History.
   *
   * Only an eligible purchase is accepted (refund-eligibility.ts: within 30
   * days, no more watched than 10% or 10 hours), and it is refunded at once
   * with no staff review, its access ending as with any refund. The
   * exceptions stay with staff as a pending request: a purchase paid by
   * bank or UPI transfer, whose money staff send back by hand; a course the
   * learner has already asked a refund of, on another purchase (one
   * automatic refund per learner and course); one the server saw much more
   * of played or opened than its progress reports; and one the gateway did
   * not refund. Staff see them on the Orders screen (needs-refund.service.ts).
   */
  async function submitStudentRefundRequest(
    userId: string,
    orderId: string,
    request: CreateStudentRefundRequest,
  ): Promise<LearnerRefundRequest> {
    const order = await orderRepo.findOrderById(database, orderId);
    if (!order || order.user_id !== userId) {
      throw CommerceErrors.ORDER_NOT_FOUND(orderId);
    }

    if (order.status !== "paid") {
      throw new AppError(
        400,
        "REFUND_REQUEST_NOT_ALLOWED",
        "Only paid orders can be submitted for a refund.",
      );
    }

    const assessment = (
      await refundEligibility.assessOrders(userId, [orderId])
    ).get(orderId);
    if (!assessment) {
      throw new AppError(
        400,
        "REFUND_REQUEST_NOT_ALLOWED",
        "This purchase has nothing to refund.",
      );
    }
    if (assessment.requestStatus) {
      throw requestAlreadyExists(assessment.requestStatus);
    }
    if (!assessment.eligibility.eligible) {
      throw new AppError(
        400,
        "REFUND_NOT_ELIGIBLE",
        toLearnerOrderRefund(assessment).reasons.join(" "),
      );
    }

    const reason = request.reason?.trim() || NO_REASON_GIVEN;
    const { retryRequestId, playbackReview } = assessment;
    // One request per order, even for two taps at once: the order row is
    // locked while the request is looked for and written.
    const { row, otherRefundPending, repeatRefund } = await database
      .transaction()
      .execute(async (trx) => {
        // Before the order's: two orders holding the same course, asked for
        // together, are taken one after the other.
        await eligibilityRepo.lockBuyerRefunds(trx, userId);
        await orderRepo.findOrderByIdForUpdate(trx, orderId);
        // Asked again on current state, under the lock: an upgrade checked
        // out since the assessment above has credited this part already.
        if (
          (
            await eligibilityRepo.listOrdersCreditedToUpgrade(trx, [orderId])
          ).has(orderId)
        ) {
          throw new AppError(
            400,
            "REFUND_NOT_ELIGIBLE",
            REFUND_REASON_MESSAGES.credited_to_upgrade,
          );
        }
        // Under the lock too, and not the assessment's answer: another of
        // the learner's orders may have been asked for since.
        const repeatRefund = (
          await eligibilityRepo.listRepeatRefundOrders(trx, [orderId])
        ).has(orderId);
        return {
          repeatRefund,
          row: await writeRequest(trx, repeatRefund),
          // Another refund of the order still waiting on the gateway: what
          // is left to refund is not known yet, so staff decide this one.
          otherRefundPending: await eligibilityRepo.hasPendingRefund(
            trx,
            orderId,
          ),
        };
      });

    async function writeRequest(trx: Executor, repeatRefund: boolean) {
      const existing = await refundRequestRepo.findRefundRequestByOrderId(
        trx,
        orderId,
      );
      if (existing) {
        // The one exception: an approved request whose refund failed at the
        // gateway. Looked at again under the lock, and asked again on the
        // same request.
        const stillFailed =
          existing.id === retryRequestId &&
          existing.status === "approved" &&
          !(await eligibilityRepo.listOrdersWithLiveRefund(trx, [orderId])).has(
            orderId,
          );
        if (!stillFailed) throw requestAlreadyExists(existing.status);
        return (await refundRequestRepo.updateRefundRequestStatus(
          trx,
          existing.id,
          {
            status: "pending",
            admin_notes:
              "The earlier refund failed at the gateway; asked again.",
            resolved_at: null,
          },
        ))!;
      }
      const now = new Date();
      const note = repeatRefund
        ? REPEAT_REFUND_NOTE
        : playbackReview
          ? PLAYBACK_REVIEW_NOTE
          : null;
      return refundRequestRepo.insertRefundRequest(trx, {
        id: crypto.randomUUID(),
        order_id: orderId,
        user_id: userId,
        reason,
        status: "pending",
        ...(note ? { admin_notes: note } : {}),
        created_at: now,
        updated_at: now,
      });
    }

    if (
      assessment.manualTransfer ||
      otherRefundPending ||
      repeatRefund ||
      playbackReview
    ) {
      return toLearnerRefundRequest(row);
    }

    let refund: Refund;
    try {
      // Started by the learner, so the refund is recorded as theirs.
      refund = await refundService.processRefund(
        userId,
        {
          orderId,
          reason: refundReason(
            `Automatic refund at the student's request: ${reason}`,
          ),
          preserveAccess: false,
          idempotencyKey: await refundKeyFor(row.id, orderId),
        },
        { initiatedBy: "student", refuseIfCreditedToUpgrade: true },
      );
    } catch (err) {
      // The gateway did not refund it, or did not say. The request stays
      // pending: staff see it in the refund requests, and approving it
      // resumes this same refund (same key) rather than starting another.
      log?.error(
        { err, orderId, refundRequestId: row.id },
        "automatic refund failed; the request is left for staff",
      );
      return toLearnerRefundRequest(row);
    }
    if (refund.status === "failed") {
      log?.error(
        { orderId, refundRequestId: row.id, refundId: refund.id },
        "automatic refund came back failed; the request is left for staff",
      );
      return toLearnerRefundRequest(row);
    }

    const approved = await refundRequestRepo.updateRefundRequestStatus(
      database,
      row.id,
      {
        status: "approved",
        admin_notes:
          "Refunded automatically: within 30 days, and no more watched than 10% or 10 hours.",
        resolved_at: new Date(),
      },
    );
    return toLearnerRefundRequest(approved ?? row);
  }

  async function listStudentRefundRequests(
    userId: string,
  ): Promise<LearnerRefundRequest[]> {
    const rows = await refundRequestRepo.listRefundRequestsByUser(
      database,
      userId,
    );
    return rows.map(toLearnerRefundRequest);
  }

  async function listAllRefundRequests(
    status?: RefundRequestStatus,
  ): Promise<RefundRequest[]> {
    const rows = await refundRequestRepo.listAllRefundRequests(
      database,
      status,
    );
    const manual = await ordersPaidByManualTransfer(
      rows.map((row) => row.order_id),
    );
    return rows.map((row) =>
      toRefundRequestContract(row, manual.has(row.order_id)),
    );
  }

  async function reviewRefundRequest(
    adminUserId: string,
    requestId: string,
    request: ReviewRefundRequest,
  ): Promise<{ refundRequest: RefundRequest; refund?: Refund }> {
    const refundReq = await refundRequestRepo.findRefundRequestById(
      database,
      requestId,
    );
    if (!refundReq) {
      throw new AppError(
        404,
        "REFUND_REQUEST_NOT_FOUND",
        "Refund request not found.",
      );
    }

    if (refundReq.status !== "pending") {
      throw new AppError(
        400,
        "REFUND_REQUEST_ALREADY_RESOLVED",
        `This refund request has already been ${refundReq.status}.`,
      );
    }

    // A reference says money went back. Dropping it quietly on a rejection
    // would leave staff believing a refund had been recorded.
    if (request.action === "reject" && request.outsideRefund) {
      throw new AppError(
        400,
        "REFUND_REQUEST_REFERENCE_NOT_ALLOWED",
        "A transfer reference can only be recorded when the refund request is approved.",
      );
    }

    const now = new Date();
    let refund: Refund | undefined;
    const paidByManualTransfer = (
      await ordersPaidByManualTransfer([refundReq.order_id])
    ).has(refundReq.order_id);

    if (request.action === "approve") {
      // Nobody approves their own refund: a team member who bought a
      // course asks like any learner, and another one decides.
      if (refundReq.user_id === adminUserId) {
        throw new AppError(
          403,
          "REFUND_REQUEST_OWN",
          "You asked for this refund yourself. Another team member has to approve it.",
        );
      }
      // Execute the refund. For an order paid by manual transfer staff have
      // already sent the money back, and `outsideRefund` carries the
      // reference of that transfer: the refund is recorded, not made. The
      // refund service decides whether the marker fits the payment (required
      // for a manual transfer, refused for a gateway payment, one reference
      // recorded once), so approving here and refunding from the order
      // answer alike. Anything it refuses is thrown before the request is
      // touched, which leaves it pending.
      // The request's key: approving one whose automatic refund was lost
      // (a gateway timeout) resumes that refund instead of making another.
      refund = await refundService.processRefund(
        adminUserId,
        {
          orderId: refundReq.order_id,
          reason: refundReason(`Approved student request: ${refundReq.reason}`),
          preserveAccess: request.preserveAccess ?? false,
          idempotencyKey: await refundKeyFor(refundReq.id, refundReq.order_id),
          ...(request.outsideRefund
            ? { outsideRefund: request.outsideRefund }
            : {}),
        },
        // The learner may have upgraded with this purchase's price since
        // asking. Approving would return money already spent on the
        // upgrade; staff can still refund the order from the Orders screen.
        { refuseIfCreditedToUpgrade: true },
      );

      const updated = await refundRequestRepo.updateRefundRequestStatus(
        database,
        requestId,
        {
          status: "approved",
          admin_notes: request.adminNotes ?? null,
          resolved_at: now,
        },
      );

      return {
        refundRequest: toRefundRequestContract(updated!, paidByManualTransfer),
        refund,
      };
    } else {
      const updated = await refundRequestRepo.updateRefundRequestStatus(
        database,
        requestId,
        {
          status: "rejected",
          admin_notes: request.adminNotes ?? null,
          resolved_at: now,
        },
      );

      return {
        refundRequest: toRefundRequestContract(updated!, paidByManualTransfer),
      };
    }
  }

  return {
    submitStudentRefundRequest,
    listStudentRefundRequests,
    listAllRefundRequests,
    reviewRefundRequest,
  };
}
