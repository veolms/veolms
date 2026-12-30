/** Orders, refunds, coupons and bundles for an AI app: buyers are codes. */
import {
  bundleItemSchema,
  courseBundleSchema,
  couponListItemSchema,
  couponSchema,
  couponSummarySchema,
  manualPaymentStatusSchema,
  orderStatsResponseSchema,
  orderStatusSchema,
  partialAccessOptionsResponseSchema,
  paymentProviderSchema,
  refundRequestStatusSchema,
  refundStatusSchema,
  type AdminOrder,
  type AdminOrdersListResponse,
  type Coupon,
  type CouponListResponse,
  type CourseBundle,
  type CreatorPaymentConfig,
  type ManualPaymentRequest,
  type NeedsRefundListResponse,
  type Refund,
  type RefundRequest,
} from "@veolms/contracts";
import { z } from "zod";
import type { AppReader } from "../actions/act-as.ts";
import { learnerCodeSchema } from "./learner-codes.ts";
import { days, queryOf, readsBehind } from "./read-job.ts";
import type { ReadToolServices, ToolServices } from "./tool-services.ts";

const defineRead = readsBehind("money_read");

const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const id = z.uuid();
const time = z.string();
const nothing = z.strictObject({});
/** Orders and refunds are in the smallest unit; prices and coupons are not. */
const PAISE = "Amounts are in paise.";
const RUPEES = "Amounts are in whole rupees.";

/** An order as staff see it, with its refunds and what went back so far. */
export async function readOrder(
  api: AppReader,
  { refundedSoFar }: Pick<ReadToolServices, "refundedSoFar">,
  orderId: string,
) {
  const [order, refunds, refunded] = await Promise.all([
    api.get(`/orders/${orderId}?view=admin`) as Promise<AdminOrder>,
    api.get(`/refunds/order/${orderId}`) as Promise<Refund[]>,
    refundedSoFar(orderId),
  ]);
  return { order, refunds, refunded };
}
export type OrderNow = Awaited<ReturnType<typeof readOrder>>;

const orderRow = z.object({
  orderId: id,
  orderNumber: z.string(),
  learnerId: id.nullable(),
  status: orderStatusSchema,
  items: z.array(z.string()),
  currency: z.string(),
  subtotalAmount: z.number(),
  discountAmount: z.number(),
  taxAmount: z.number(),
  totalAmount: z.number(),
  couponCode: z.string().nullable(),
  paidWith: z.string().nullable(),
  refundWaiting: z.boolean(),
  paidAt: time.nullable(),
  createdAt: time,
});
const rowOf = (order: AdminOrder, ids: Map<string, string>) => ({
  ...order,
  orderId: order.id,
  learnerId: ids.get(order.admin.student.username) ?? null,
  items: order.items.map((item) => item.titleSnapshot),
  couponCode: order.admin.coupon?.code ?? null,
  paidWith:
    order.admin.payment?.paymentMethod?.method ??
    order.admin.payment?.gatewayProvider ??
    null,
  refundWaiting: order.admin.refundWaiting ?? false,
});
const buyersOf = (services: ToolServices, orders: readonly AdminOrder[]) =>
  services.idsOfUsernames(orders.map((order) => order.admin.student.username));

const coupon = couponSchema.omit({ id: true }).strip().extend({
  couponId: id,
  startsAt: time,
  expiresAt: time,
});
const bundle = courseBundleSchema
  .extend({
    createdAt: time,
    updatedAt: time,
    items: z
      .array(
        bundleItemSchema.pick({ courseId: true, courseTitle: true }).strip(),
      )
      .optional(),
  })
  .strip();

export const MONEY_READS = [
  defineRead({
    action: "orders",
    does: `Orders, newest first, by course, status, days, one learner's code, or one whole order number. ${PAISE}`,
    example: { status: "paid" as const },
    input: z.strictObject({
      courseId: id.optional(),
      status: orderStatusSchema.optional(),
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      learner: learnerCodeSchema.optional(),
      orderNumber: z.string().trim().min(3).max(60).optional(),
      cursor: z.string().max(500).optional(),
    }),
    output: z.object({
      orders: z.array(orderRow),
      nextCursor: z.string().nullable(),
    }),
    permission: "billing.read",
    platformWide: true,
    read: async (
      api,
      { learner, orderNumber, ...filters },
      { services, actor },
    ) => {
      const buyer = learner && (await services.learner(actor.id, learner));
      const page = (await api.get(
        `/orders${queryOf({ ...days(filters), view: "admin", limit: 50, search: orderNumber ?? (buyer ? buyer.username : undefined) })}`,
      )) as AdminOrdersListResponse;
      // The route's search takes parts and names too: only the whole counts.
      const orders = page.orders.filter(
        (order) =>
          (!orderNumber ||
            order.orderNumber.toLowerCase() === orderNumber.toLowerCase()) &&
          (!buyer || order.admin.student.username === buyer.username),
      );
      const ids = await buyersOf(services, orders);
      return {
        orders: orders.map((order) => rowOf(order, ids)),
        // A next page of a search would tell that a part was found.
        nextCursor: orderNumber ? null : page.nextCursor,
      };
    },
  }),
  defineRead({
    action: "order_stats",
    does: `Sales, buyers, discounts and refunds of the orders in a range of days. ${PAISE}`,
    example: { from: "2026-01-01", to: "2026-12-31" },
    input: z.strictObject({
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      courseId: id.optional(),
    }),
    output: orderStatsResponseSchema,
    permission: "billing.read",
    platformWide: true,
    read: (api, input) => api.get(`/orders/stats${queryOf(days(input))}`),
  }),
  defineRead({
    action: "open_order",
    does: `One order: what was bought and paid, and its refunds. ${PAISE}`,
    example: { orderId: EXAMPLE },
    input: z.strictObject({ orderId: id }),
    output: orderRow.extend({
      leftToRefund: z.number(),
      refunds: z.array(
        z.object({
          amount: z.number(),
          status: refundStatusSchema,
          createdAt: time,
        }),
      ),
    }),
    permission: "billing.read",
    platformWide: true,
    read: async (api, { orderId }, { services }) => {
      const { order, refunds, refunded } = await readOrder(
        api,
        services,
        orderId,
      );
      return {
        ...rowOf(order, await buyersOf(services, [order])),
        refunds,
        leftToRefund: ["paid", "partially_refunded"].includes(order.status)
          ? order.totalAmount - refunded
          : 0,
      };
    },
  }),
  defineRead({
    action: "needs_refund",
    does: `Money that should go back: paid twice, sent for a closed order, or asked for by a learner. ${PAISE}`,
    example: {},
    input: z.strictObject({ cursor: z.string().max(500).optional() }),
    output: z.object({
      entries: z.array(
        z.object({
          kind: z.string(),
          entryId: id,
          learnerId: id.nullable(),
          bought: z.string(),
          orderId: id,
          orderNumber: z.string(),
          amount: z.number(),
          currency: z.string(),
          at: time,
        }),
      ),
      nextCursor: z.string().nullable(),
    }),
    permission: "billing.read",
    platformWide: true,
    read: async (api, { cursor }, { services }) => {
      const page = (await api.get(
        `/orders/needs-refund${queryOf({ cursor, include: "refund_requests" })}`,
      )) as NeedsRefundListResponse;
      const ids = await services.idsOfUsernames(
        page.entries.flatMap((entry) => entry.buyer.username ?? []),
      );
      return {
        ...page,
        entries: page.entries.map((entry) => ({
          kind: entry.kind,
          entryId: entry.id,
          learnerId: ids.get(entry.buyer.username ?? "") ?? null,
          bought:
            "courseTitle" in entry ? entry.courseTitle : entry.bundleTitle,
          orderId: entry.order.id,
          orderNumber: entry.order.orderNumber,
          amount: entry.amount,
          currency: entry.currency,
          at: "paidAt" in entry ? entry.paidAt : entry.submittedAt,
        })),
      };
    },
  }),
  defineRead({
    action: "refund_requests",
    does: "Learners who ask for their money back. Why they ask is on our own page only.",
    example: { status: "pending" as const },
    input: z.strictObject({ status: refundRequestStatusSchema.optional() }),
    output: z.object({
      requests: z.array(
        z.object({
          requestId: id,
          orderId: id,
          learnerId: id,
          status: refundRequestStatusSchema,
          paidByManualTransfer: z.boolean().optional(),
          createdAt: time,
        }),
      ),
    }),
    permission: "refund.review",
    platformWide: true,
    read: async (api, input) => ({
      requests: (
        (await api.get(`/refund-requests${queryOf(input)}`)) as RefundRequest[]
      ).map((one) => ({ ...one, requestId: one.id, learnerId: one.userId })),
    }),
  }),
  defineRead({
    action: "offline_payments",
    does: "Payments learners say they sent by UPI or bank transfer. The reference is on our own page only.",
    example: { status: "pending" as const },
    input: z.strictObject({ status: manualPaymentStatusSchema.optional() }),
    output: z.object({
      payments: z.array(
        z.object({
          requestId: id,
          orderId: id,
          learnerId: id,
          paymentMethod: z.string(),
          status: manualPaymentStatusSchema,
          createdAt: time,
        }),
      ),
    }),
    permission: "payment.manual.verify",
    platformWide: true,
    read: async (api, input) => ({
      payments: (
        (await api.get(
          `/manual-payments${queryOf(input)}`,
        )) as ManualPaymentRequest[]
      ).map((one) => ({ ...one, requestId: one.id, learnerId: one.userId })),
    }),
  }),
  defineRead({
    action: "coupons",
    does: `Coupons this person may see, and how often each was used. ${RUPEES} Only totalDiscountGiven of the summary is in paise.`,
    example: {},
    input: z.strictObject({
      courseId: id.optional(),
      cursor: z.string().max(500).optional(),
    }),
    output: z.object({
      coupons: z.array(
        couponListItemSchema.omit({ id: true }).strip().extend({
          couponId: id,
          startsAt: time,
          expiresAt: time,
          createdAt: time,
        }),
      ),
      nextCursor: z.string().nullable(),
      summary: couponSummarySchema.optional(),
    }),
    permission: "coupon.read",
    read: async (api, input) => {
      const page = (await api.get(
        `/coupons${queryOf(input)}`,
      )) as CouponListResponse;
      return {
        ...page,
        coupons: page.items.map((one) => ({ ...one, couponId: one.id })),
      };
    },
  }),
  defineRead({
    action: "open_coupon",
    does: `One coupon with all its rules. ${RUPEES}`,
    example: { couponId: EXAMPLE },
    input: z.strictObject({ couponId: id }),
    output: coupon,
    permission: "coupon.read",
    read: async (api, { couponId }) => ({
      ...((await api.get(`/coupons/${couponId}`)) as Coupon),
      couponId,
    }),
  }),
  defineRead({
    action: "bundles",
    does: `Bundles of courses sold together, drafts too. ${RUPEES}`,
    example: {},
    input: nothing,
    output: z.object({ bundles: z.array(bundle) }),
    permission: "bundle.manage",
    platformWide: true,
    read: async (api) => ({
      bundles: (await api.get("/bundles/manage")) as CourseBundle[],
    }),
  }),
  defineRead({
    action: "open_bundle",
    does: `One bundle with its courses. ${RUPEES}`,
    example: { bundleId: EXAMPLE },
    input: z.strictObject({ bundleId: id }),
    output: bundle,
    permission: "bundle.manage",
    platformWide: true,
    read: (api, { bundleId }) => api.get(`/bundles/manage/${bundleId}`),
  }),
  defineRead({
    action: "course_offers",
    does: "Parts of courses that are sold on their own, to use in a coupon.",
    example: {},
    input: nothing,
    output: partialAccessOptionsResponseSchema,
    permission: "coupon.manage",
    read: (api) => api.get("/course-offers"),
  }),
  defineRead({
    action: "gateway",
    does: "Which payment service is set up, and whether it is on. Never its keys.",
    example: {},
    input: nothing,
    output: z.object({
      gateways: z.array(
        z.object({
          provider: paymentProviderSchema,
          isActive: z.boolean(),
          hasWebhookSecret: z.boolean(),
        }),
      ),
    }),
    permission: "payment.gateway.manage",
    platformWide: true,
    read: async (api) => {
      const found = (await api.get("/payments/gateway-config")) as
        CreatorPaymentConfig | CreatorPaymentConfig[] | null;
      return { gateways: found ? [found].flat() : [] };
    },
  }),
];
