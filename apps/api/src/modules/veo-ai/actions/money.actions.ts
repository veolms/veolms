/**
 * What an AI app may ask for about money. Every one of them waits for the
 * person's click with a fresh code, and our own page says the amount.
 */
import {
  createBundleRequestSchema,
  createCouponRequestSchema,
  formatMoney,
  updateBundleRequestSchema,
  updateCouponRequestSchema,
  type AdminOrder,
  type Coupon,
  type CourseBundle,
  type ManualPaymentRequest,
  type RefundRequest,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { readOrder, type OrderNow } from "../tools/money-read.tools.ts";
import { defineAction, type LookContext } from "./action.ts";
import { EXAMPLE, id, readCourse } from "./course-looks.ts";

const money = {
  door: "money_change",
  mode: "confirm",
  proof: true,
  platformWide: true,
} as const;

const refuse = (code: string, message: string) =>
  new AppError(409, code, message);
const notFound = (what: string) =>
  new AppError(404, "NOT_FOUND", `There is no ${what} with that id.`);

const buyerOf = ({ admin: { student } }: AdminOrder) =>
  `${student.displayName} (@${student.username})`;
const itemsOf = (order: AdminOrder) =>
  order.items.map((item) => `"${item.titleSnapshot}"`).join(", ");
const inOrder = (order: AdminOrder, amount: number) =>
  formatMoney(amount, { currency: order.currency });
const orderBefore = ({ order, refunds, refunded }: OrderNow) => ({
  status: order.status,
  paid: inOrder(order, order.totalAmount),
  refundedBefore: inOrder(order, refunded),
  // A refund that failed in between is a change too.
  refunds: refunds.map((one) => `${one.id} ${one.status}`),
});

/** What was paid and what went back before, beside the sum on the page. */
const history = ({ order, refunded }: OrderNow) =>
  `paid ${inOrder(order, order.totalAmount)}, ${refunded ? inOrder(order, refunded) : "nothing"} went back before`;

/** An order whose money we can give back, and how much of it is left. */
function refundable({ order, refunded }: OrderNow): number {
  if (order.admin.payment?.gatewayProvider === "manual")
    throw refuse(
      "PAID_BY_TRANSFER",
      "This was paid by bank or UPI transfer. The person sends the money back and records it in ProCodrr.",
    );
  const left = order.totalAmount - refunded;
  if (
    !["paid", "partially_refunded"].includes(order.status) ||
    order.admin.refundWaiting ||
    left <= 0
  )
    throw refuse(
      "NOT_REFUNDABLE",
      "This order has nothing to give back now, or a refund of it is on its way.",
    );
  return left;
}

/** Before the titles: a long list of them is cut off at its end. */
const accessAfter = (keepAccess: boolean) =>
  `, and the learner ${keepAccess ? "keeps" : "loses"} access`;

const refund = defineAction({
  ...money,
  permission: "billing.manage",
  action: "refund",
  does: "Give an order's money back, all that is left or a part. Amount in paise. keepAccess says whether the learner keeps what they bought.",
  example: { orderId: EXAMPLE, amount: 49900, keepAccess: false },
  input: z.strictObject({
    orderId: id,
    amount: z.number().int().positive().optional(),
    keepAccess: z.boolean(),
  }),
  look: async ({ api, services }, { orderId, amount, keepAccess }) => {
    const now = await readOrder(api, services, orderId);
    const { order, refunds, refunded } = now;
    const left = refundable(now);
    const sum = amount ?? left;
    if (sum > left)
      throw refuse(
        "TOO_MUCH",
        `Only ${inOrder(order, left)} of this order is left to give back.`,
      );
    if (sum < left && !keepAccess)
      throw refuse(
        "ACCESS_STAYS",
        "Only when the whole money goes back does the learner lose the course. Ask with keepAccess true, or use revoke_access too.",
      );
    const what = `Refund ${inOrder(order, sum)} of order ${order.orderNumber} (${history(now)})`;
    return {
      says: `${what}${accessAfter(keepAccess)}: ${itemsOf(order)}`,
      page: `${what} to ${buyerOf(order)}${accessAfter(keepAccess)}: ${itemsOf(order)}`,
      before: orderBefore(now),
      after: {
        refund: inOrder(order, sum),
        refundedInAll: inOrder(order, refunded + sum),
        learnerKeepsAccess: keepAccess,
      },
      warning: "The money goes back at once. This cannot be undone.",
      version: sum,
      // The same refund of the same order as it was shown is made once.
      object: `ai:${orderId}:${refunds.length}:${sum}:${keepAccess ? "keep" : "end"}`,
    };
  },
  calls: ({ orderId, keepAccess }, { version, object }) => [
    {
      method: "POST",
      path: `/orders/${orderId}/refund`,
      body: {
        amount: version,
        preserveAccess: keepAccess,
        idempotencyKey: object,
      },
    },
  ],
});

const reviewRefundRequest = defineAction({
  ...money,
  permission: "refund.review",
  action: "review_refund_request",
  does: "Answer a learner who asks for their money back: approve gives back all that is left, reject gives nothing.",
  example: {
    requestId: EXAMPLE,
    decision: "approve" as const,
    keepAccess: false,
  },
  input: z
    .strictObject({
      requestId: id,
      decision: z.enum(["approve", "reject"]),
      keepAccess: z.boolean().optional(),
    })
    .refine(
      (input) => input.decision === "reject" || input.keepAccess !== undefined,
      { message: "Say whether they keep access.", path: ["keepAccess"] },
    ),
  look: async ({ api, services }, { requestId, decision, keepAccess }) => {
    const waiting = (await api.get(
      "/refund-requests?status=pending",
    )) as RefundRequest[];
    const request = waiting.find((one) => one.id === requestId);
    if (!request) throw notFound("waiting refund request");
    const now = await readOrder(api, services, request.orderId);
    const { order } = now;
    const approve = decision === "approve";
    const sum = approve ? inOrder(order, refundable(now)) : null;
    const what = approve
      ? `Give ${sum} back for order ${order.orderNumber} (${history(now)})`
      : `Say no to the refund asked for order ${order.orderNumber}`;
    // The input's own check: an approval always says it.
    const access = approve ? accessAfter(keepAccess!) : "";
    return {
      says: `${what}${access} (${itemsOf(order)})`,
      page: `${what}, asked by ${buyerOf(order)}${access} (${itemsOf(order)})`,
      before: { ...orderBefore(now), answer: "waiting" },
      after: approve
        ? { answer: "yes", refund: sum, learnerKeepsAccess: keepAccess }
        : { answer: "no" },
      warning: `They wrote: "${request.reason}"${approve ? " The money goes back at once. This cannot be undone." : ""}`,
    };
  },
  calls: ({ requestId, decision, keepAccess }) => [
    {
      method: "POST",
      path: `/refund-requests/${requestId}/review`,
      body: {
        action: decision,
        ...(decision === "approve" ? { preserveAccess: keepAccess } : {}),
      },
    },
  ],
});

const verifyOfflinePayment = defineAction({
  ...money,
  permission: "payment.manual.verify",
  action: "verify_offline_payment",
  does: "Say that a UPI or bank transfer arrived (verify: the learner gets the course) or did not (reject). The person checks their bank first.",
  example: { requestId: EXAMPLE, decision: "verify" as const },
  input: z.strictObject({
    requestId: id,
    decision: z.enum(["verify", "reject"]),
  }),
  look: async ({ api }, { requestId, decision }) => {
    const waiting = (await api.get(
      "/manual-payments?status=pending",
    )) as ManualPaymentRequest[];
    const payment = waiting.find((one) => one.id === requestId);
    if (!payment) throw notFound("waiting payment");
    const order = (await api.get(
      `/orders/${payment.orderId}?view=admin`,
    )) as AdminOrder;
    const sum = inOrder(order, order.totalAmount);
    const what =
      decision === "verify"
        ? `Say that ${sum} arrived for order ${order.orderNumber}`
        : `Say that ${sum} did not arrive for order ${order.orderNumber}`;
    return {
      says: `${what} (${itemsOf(order)})`,
      page: `${what} (${itemsOf(order)}), sent by ${buyerOf(order)}`,
      before: { orderStatus: order.status, payment: "waiting" },
      after: {
        payment: decision === "verify" ? "arrived" : "did not arrive",
        amount: sum,
        sentBy: payment.paymentMethod,
        reference: payment.transactionReference,
      },
      warning:
        decision === "verify"
          ? "Look for this reference in your bank first. The learner gets the course at once."
          : "The learner does not get the course. Nobody tells them: write to them yourself.",
    };
  },
  calls: ({ requestId, decision }) => [
    {
      method: "POST",
      path: `/manual-payments/${requestId}/verify`,
      body: { action: decision },
    },
  ],
});

const time = z.iso.datetime();
const rupees = (amount: number) => formatMoney(amount, { unit: "major" });

/** Titles of courses, read as the person: their own, or refused. */
const courseTitles = async (context: LookContext, ids: readonly string[]) =>
  await Promise.all(
    ids.map(async (one) => (await readCourse(context, one)).course.title),
  );

type CouponFields = Partial<
  Omit<Coupon, "id" | "description"> & { description: string | null }
>;

/** A coupon's fields as a person reads them; only those that are there. */
async function couponInWords(
  context: LookContext,
  fields: CouponFields,
  type: Coupon["discountType"],
) {
  const { restrictedCourseIds, restrictedBundleIds, discountRules } = fields;
  const bundleIds = [
    ...(restrictedBundleIds ?? []),
    ...(discountRules ?? []).flatMap((rule) =>
      rule.targetType === "bundle" ? rule.targetId : [],
    ),
  ];
  const bundles = bundleIds.length
    ? ((await context.api.get("/bundles/manage")) as CourseBundle[])
    : [];
  const bundleTitle = (one: string) =>
    bundles.find((bundle) => bundle.id === one)?.title ?? one;
  const off = (kind: Coupon["discountType"], value: number) =>
    kind === "percentage" ? `${value}%` : rupees(value);
  const words: Record<string, string | number | boolean | null | string[]> = {};
  if (fields.code !== undefined) words.code = fields.code;
  if (fields.description !== undefined) words.description = fields.description;
  if (fields.discountValue !== undefined || fields.discountType !== undefined)
    words.discount = off(type, fields.discountValue ?? 0);
  if (fields.maxDiscountAmount !== undefined)
    words.atMost =
      fields.maxDiscountAmount === null
        ? "no limit"
        : rupees(fields.maxDiscountAmount);
  if (fields.minOrderAmount !== undefined)
    words.orderFrom = rupees(fields.minOrderAmount);
  if (fields.startsAt !== undefined)
    words.startsAt = new Date(fields.startsAt).toISOString();
  if (fields.expiresAt !== undefined)
    words.expiresAt = new Date(fields.expiresAt).toISOString();
  if (fields.globalUsageLimit !== undefined)
    words.usesInAll = fields.globalUsageLimit ?? "no limit";
  if (fields.perUserLimit !== undefined)
    words.usesPerLearner = fields.perUserLimit;
  if (fields.isActive !== undefined) words.on = fields.isActive;
  // Limited to courses it works on no bundle, and the other way round.
  if (restrictedCourseIds !== undefined)
    words.courses = restrictedCourseIds?.length
      ? await courseTitles(context, restrictedCourseIds)
      : restrictedBundleIds?.length
        ? "no course"
        : "every course";
  if (restrictedBundleIds !== undefined)
    words.bundles = restrictedBundleIds?.length
      ? restrictedBundleIds.map(bundleTitle)
      : restrictedCourseIds?.length
        ? "no bundle"
        : "every bundle";
  if (discountRules !== undefined)
    words.ownDiscounts = await Promise.all(
      discountRules.map(async (rule) => {
        const title =
          rule.targetType === "course"
            ? (await readCourse(context, rule.targetId)).course.title
            : bundleTitle(rule.targetId);
        const cap = rule.maxDiscountAmount;
        return `"${title}": ${off(rule.discountType, rule.discountValue)}${cap ? `, at most ${rupees(cap)}` : ""}`;
      }),
    );
  return words;
}
/** A percentage over 100 is refused by the route only at the click. */
const percentFits = (type: Coupon["discountType"], value: number) => {
  if (type === "percentage" && value > 100)
    throw refuse("TOO_MUCH", "A percentage cannot be over 100.");
};

const coupons = { ...money, permission: "coupon.manage" } as const;
/** Teachers may have coupons for their own courses: the route checks. */
const ownCoupons = { ...coupons, platformWide: false } as const;

const couponInput = createCouponRequestSchema.extend({
  startsAt: time,
  expiresAt: time,
});

const couponAdd = defineAction({
  ...ownCoupons,
  action: "coupon_add",
  does: "Make a coupon. Amounts in whole rupees. Without courses or bundles it works on everything.",
  example: {
    code: "DIWALI20",
    discountType: "percentage" as const,
    discountValue: 20,
    startsAt: "2027-10-20T00:00:00.000Z",
    expiresAt: "2027-11-05T00:00:00.000Z",
    minOrderAmount: 0,
    perUserLimit: 1,
    isActive: true,
  } as z.output<typeof couponInput>,
  input: couponInput,
  look: async (context, input) => {
    percentFits(input.discountType, input.discountValue);
    if (new Date(input.expiresAt) <= new Date(input.startsAt))
      throw refuse("DATES", "It must end after it starts.");
    return {
      says: `Make the coupon ${input.code}`,
      before: {},
      after: await couponInWords(
        context,
        {
          restrictedCourseIds: null,
          restrictedBundleIds: null,
          globalUsageLimit: null,
          maxDiscountAmount: null,
          ...input,
        },
        input.discountType,
      ),
    };
  },
  calls: (body) => [{ method: "POST", path: "/coupons", body }],
});

const couponEdit = defineAction({
  ...ownCoupons,
  action: "coupon_edit",
  does: "Change a coupon. What is left out stays as it is; a list replaces the whole list.",
  example: { couponId: EXAMPLE, isActive: false },
  input: updateCouponRequestSchema.extend({
    couponId: id,
    startsAt: time.optional(),
    expiresAt: time.optional(),
  }),
  look: async (context, { couponId, ...fields }) => {
    const now = (await context.api.get(`/coupons/${couponId}`)) as Coupon;
    const type = fields.discountType ?? now.discountType;
    const value = fields.discountValue ?? now.discountValue;
    percentFits(type, value);
    const discount =
      fields.discountType !== undefined || fields.discountValue !== undefined
        ? { discountType: type, discountValue: value }
        : {};
    // The two lists say together what it works on: both are shown.
    const works =
      fields.restrictedCourseIds !== undefined ||
      fields.restrictedBundleIds !== undefined
        ? {
            restrictedCourseIds: now.restrictedCourseIds ?? null,
            restrictedBundleIds: now.restrictedBundleIds ?? null,
          }
        : {};
    return {
      says: `Change the coupon ${now.code}`,
      before: await couponInWords(
        context,
        {
          description: null,
          restrictedCourseIds: null,
          restrictedBundleIds: null,
          ...now,
        } as CouponFields,
        now.discountType,
      ),
      after: await couponInWords(
        context,
        { ...works, ...fields, ...discount },
        type,
      ),
    };
  },
  calls: ({ couponId, ...body }) => [
    { method: "PATCH", path: `/coupons/${couponId}`, body },
  ],
});

const couponDelete = defineAction({
  ...coupons,
  permission: "coupon.delete",
  action: "coupon_delete",
  does: "Delete a coupon nobody used. One that was used is switched off with coupon_edit.",
  example: { couponId: EXAMPLE },
  input: z.strictObject({ couponId: id }),
  removes: true,
  look: async (context, { couponId }) => {
    const now = (await context.api.get(`/coupons/${couponId}`)) as Coupon;
    return {
      says: `Delete the coupon ${now.code}`,
      before: { coupon: now.code },
      after: { coupon: null },
      warning: "This cannot be undone. A coupon that was used is not deleted.",
    };
  },
  calls: ({ couponId }) => [{ method: "DELETE", path: `/coupons/${couponId}` }],
});

const bundles = { ...money, permission: "bundle.manage" } as const;

/** A bundle's fields as a person reads them; only those that are there. */
async function bundleInWords(
  context: LookContext,
  {
    price,
    currency,
    courseIds,
    ...rest
  }: Partial<z.output<typeof updateBundleRequestSchema>>,
) {
  return {
    ...rest,
    ...(price === undefined
      ? {}
      : { price: formatMoney(price, { unit: "major", currency }) }),
    ...(courseIds === undefined
      ? {}
      : { courses: await courseTitles(context, courseIds) }),
  };
}
const readBundle = async ({ api }: LookContext, bundleId: string) =>
  (await api.get(`/bundles/manage/${bundleId}`)) as CourseBundle;

const bundleInput = createBundleRequestSchema.omit({ thumbnailMediaId: true });

const bundleAdd = defineAction({
  ...bundles,
  action: "bundle_add",
  does: "Sell courses together for one price, in whole rupees. A draft until its status is published. Its picture is added in ProCodrr.",
  example: {
    slug: "full-stack",
    title: "Full stack",
    price: 4999,
    courseIds: [EXAMPLE],
    status: "draft" as const,
    currency: "INR",
  } as z.output<typeof bundleInput>,
  input: bundleInput,
  look: async (context, input) => ({
    says: `Make the bundle "${input.title}"${input.status === "published" ? " and sell it" : ""}`,
    before: {},
    after: await bundleInWords(context, input),
  }),
  calls: (body) => [{ method: "POST", path: "/bundles", body }],
});

const bundleEdit = defineAction({
  ...bundles,
  action: "bundle_edit",
  does: "Change a bundle. What is left out stays as it is; courseIds replaces the whole list.",
  example: { bundleId: EXAMPLE, price: 3999 },
  input: updateBundleRequestSchema
    .omit({ thumbnailMediaId: true })
    .extend({ bundleId: id }),
  look: async (context, { bundleId, ...fields }) => {
    const now = await readBundle(context, bundleId);
    // A price without its currency would not say what it is.
    const priced =
      fields.price !== undefined || fields.currency !== undefined
        ? {
            price: fields.price ?? now.price,
            currency: fields.currency ?? now.currency,
          }
        : {};
    return {
      says: `Change the bundle "${now.title}"`,
      before: await bundleInWords(context, {
        slug: now.slug,
        title: now.title,
        description: now.description ?? null,
        status: now.status,
        price: now.price,
        currency: now.currency,
        courseIds: now.items?.map((item) => item.courseId) ?? [],
      }),
      after: await bundleInWords(context, { ...fields, ...priced }),
      ...(fields.courseIds
        ? { warning: "Who bought it before keeps the courses they got." }
        : {}),
    };
  },
  calls: ({ bundleId, ...body }) => [
    { method: "PATCH", path: `/bundles/${bundleId}`, body },
  ],
});

const bundleDelete = defineAction({
  ...bundles,
  action: "bundle_delete",
  does: "Stop selling a bundle and delete it.",
  example: { bundleId: EXAMPLE },
  input: z.strictObject({ bundleId: id }),
  removes: true,
  look: async (context, { bundleId }) => {
    const now = await readBundle(context, bundleId);
    return {
      says: `Delete the bundle "${now.title}"`,
      before: { status: now.status },
      after: { status: "deleted" },
      warning:
        "This cannot be undone. Who bought it keeps the courses they got.",
    };
  },
  calls: ({ bundleId }) => [{ method: "DELETE", path: `/bundles/${bundleId}` }],
});

export const MONEY_ACTIONS = [
  refund,
  reviewRefundRequest,
  verifyOfflinePayment,
  couponAdd,
  couponEdit,
  couponDelete,
  bundleAdd,
  bundleEdit,
  bundleDelete,
];
