/**
 * The academy's own interest-free EMI. A course is paid in 2 or 3 parts,
 * each a normal order; each part opens its share of the sections. Who is
 * offered it, what an order may charge and what a payment opens are decided
 * here and nowhere else.
 */
import crypto from "node:crypto";

import type {
  CheckoutEmi,
  CreateCheckoutOrderRequest,
  EmiOffer,
  EmiPlanState,
} from "@veolms/contracts";

import {
  findAccessGrant,
  insertAccessGrant,
} from "../../access/access.repository.ts";
import { grantSectionIds } from "../../access/course-openness.ts";
import * as enrollmentRepo from "../enrollments/enrollment.repository.ts";
import type { PricedOrder } from "../pricing/pricing.service.ts";
import { CommerceErrors } from "../shared/commerce.errors.ts";
import { pricingAmountToMinorUnits } from "../shared/currency.ts";
import type { Executor } from "../shared/repository.types.ts";
import * as emiRepo from "./emi.repository.ts";
import {
  EMI_MIN_RUPEES,
  emiAmounts,
  emiDueDates,
  emiSections,
} from "./emi.split.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** What an order carries about the EMIs it pays. */
export interface EmiOrderLink {
  planId: string;
  from: number;
  to: number;
  /** The plan's whole price, in paise: an open order is only reused for it. */
  totalAmount: number;
  /** Set with EMI 1: the plan to write beside the order. */
  newPlan?: Parameters<typeof emiRepo.insertPlan>[1];
}

/**
 * The EMIs a course is sold in at `totalRupees` (its price today unless a
 * coupon made it less), or null where it is not sold by EMI: only one
 * published course in rupees, open to everyone, sold on its own, with no
 * EMI under the smallest and a section for each.
 */
export async function findEmiOffer(
  database: Executor,
  courseId: string,
  totalRupees?: number,
  now = new Date(),
): Promise<EmiOffer | null> {
  const course = await emiRepo.findCourseTerms(database, courseId);
  if (
    !course ||
    course.status !== "published" ||
    course.unlisted ||
    course.pricing_type !== "paid" ||
    course.currency !== "INR" ||
    course.access_type === "restricted" ||
    !course.emi_parts
  ) {
    return null;
  }
  const total = totalRupees ?? course.sale_price;
  const count = course.emi_parts;
  if (Math.floor(total / count) < EMI_MIN_RUPEES) return null;
  const sections = await emiRepo.listSectionSizes(database, courseId);
  if (sections.length < count) return null;

  const dates = emiDueDates(now, count);
  const split = emiSections(sections, count);
  return {
    parts: emiAmounts(total, count).map((rupees, index) => ({
      number: index + 1,
      amount: pricingAmountToMinorUnits(rupees, "INR", "major"),
      dueOn: dates[index]!,
      sectionIds: split[index]!,
    })),
    accessEndsAt:
      course.duration_type === "fixed_duration" && course.duration_days
        ? new Date(now.getTime() + course.duration_days * DAY_MS).toISOString()
        : null,
  };
}

/** Sections of the course already open to them, by a link for one. */
export async function holdsPartOfCourse(
  database: Executor,
  userId: string,
  courseId: string,
  now = new Date(),
): Promise<boolean> {
  const grant = await findAccessGrant(database, userId, courseId);
  return (
    grant?.status === "active" &&
    (!grant.valid_until || new Date(grant.valid_until) > now) &&
    grantSectionIds(grant) !== null
  );
}

interface EmiCharge {
  userId: string;
  courseId: string;
  planId: string;
  from: number;
  to: number;
}

/**
 * Why EMIs `from`..`to` of a plan may not be charged now, or null. Asked
 * when an order is made or continued, and again under the buyer's lock when
 * its money arrives: money for an EMI that may not be charged goes back.
 */
export async function findEmiRefusal(
  database: Executor,
  charge: EmiCharge,
  now = new Date(),
): Promise<string | null> {
  const parts = await emiRepo.listParts(database, charge.planId);
  const wanted = parts.filter(
    (part) => part.number >= charge.from && part.number <= charge.to,
  );
  if (wanted.some((part) => part.paid_order_id)) {
    return "This EMI is already paid.";
  }
  if (charge.from === 1) {
    if (
      await holdsPartOfCourse(database, charge.userId, charge.courseId, now)
    ) {
      return "You already have part of this course. Pay for the rest at once.";
    }
    const owned = await enrollmentRepo.listUserEnrolledCourseIds(
      database,
      charge.userId,
    );
    return owned.includes(charge.courseId)
      ? "You are already enrolled in this course."
      : null;
  }
  const plan = await emiRepo.findPlan(database, charge.planId);
  if (
    !plan?.started_at ||
    parts.some((part) => part.number < charge.from && !part.paid_order_id)
  ) {
    return "Pay the earlier EMI first.";
  }
  if (await emiRepo.isPlanRefunded(database, plan.id)) {
    return "This EMI plan was refunded, so no more of it can be paid.";
  }
  const grant = await findAccessGrant(database, plan.user_id, plan.course_id);
  if (grant?.status !== "active") {
    return "Your access to this course was taken away.";
  }
  // The grant's end, not the plan's: staff may have extended it.
  if (grant.valid_until && new Date(grant.valid_until) <= now) {
    return "Your access to this course has ended.";
  }
  // Staff, or another purchase, opened all of it: nothing is left to buy.
  return grantSectionIds(grant) === null
    ? "You already have the whole course."
    : null;
}

/** The learner's unfinished plan of a course, while it can still be paid. */
export async function findEmiPlanState(
  database: Executor,
  userId: string,
  courseId: string,
  now = new Date(),
): Promise<EmiPlanState | null> {
  const plan = await emiRepo.findStartedPlan(database, userId, courseId);
  if (!plan) return null;
  const parts = await emiRepo.listParts(database, plan.id);
  const next = parts.find((part) => !part.paid_order_id);
  if (!next) return null;
  const refusal = await findEmiRefusal(
    database,
    { userId, courseId, planId: plan.id, from: next.number, to: next.number },
    now,
  );
  if (refusal) return null;
  return {
    paid: next.number - 1,
    parts: parts.map((part) => ({
      number: part.number,
      amount: part.amount,
      dueOn: part.due_on,
      sectionIds: part.section_ids,
    })),
  };
}

function singleCourse(items: CreateCheckoutOrderRequest["items"]) {
  const [item, ...more] = items;
  return item &&
    more.length === 0 &&
    item.itemType === "course" &&
    !item.customAmount
    ? (item.courseId ?? null)
    : null;
}

/**
 * The price of an EMI order. EMI 1 is priced as any purchase of the course
 * is (`calculate`, coupon included) and then cut; a later EMI is what the
 * plan says, whatever the course costs or whether it is still on sale.
 */
export async function priceEmiOrder({
  database,
  userId,
  items,
  emi,
  calculate,
  now = new Date(),
}: {
  database: Executor;
  userId: string;
  items: CreateCheckoutOrderRequest["items"];
  emi: CheckoutEmi;
  calculate: () => Promise<PricedOrder>;
  now?: Date;
}): Promise<{ pricing: PricedOrder; link: EmiOrderLink }> {
  const courseId = singleCourse(items);
  if (!courseId) throw CommerceErrors.EMI_NOT_AVAILABLE();

  const plan = await emiRepo.findStartedPlan(database, userId, courseId);
  const state = plan && (await findEmiPlanState(database, userId, courseId));
  if (plan && state) {
    const from = state.paid + 1;
    if (emi.number !== from) throw CommerceErrors.EMI_ALREADY_PAID();
    const to = emi.rest ? state.parts.length : from;
    const amount = state.parts
      .slice(from - 1, to)
      .reduce((sum, part) => sum + part.amount, 0);
    const course = await emiRepo.findCourseTerms(database, courseId);
    const rupees = amount / 100;
    return {
      link: { planId: plan.id, from, to, totalAmount: plan.total_amount },
      pricing: {
        amountUnit: "major",
        currency: "INR",
        subtotalAmount: rupees,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: rupees,
        items: [
          {
            itemType: "course",
            itemId: courseId,
            title: course?.title ?? "Course",
            unitPrice: rupees,
            discountAmount: 0,
            taxAmount: 0,
            finalAmount: rupees,
            voluntaryAmount: 0,
            creditedOrderItemIds: null,
          },
        ],
      },
    };
  }

  // No plan to go on with: only EMI 1 can be bought. Pricing refuses a
  // course the buyer already holds.
  const pricing = await calculate();
  if (emi.number !== 1 || emi.rest) throw CommerceErrors.EMI_ALREADY_PAID();
  const offer =
    pricing.currency === "INR" &&
    !pricing.upgradeCredit &&
    !(await holdsPartOfCourse(database, userId, courseId, now))
      ? await findEmiOffer(database, courseId, pricing.totalAmount, now)
      : null;
  if (!offer) throw CommerceErrors.EMI_NOT_AVAILABLE();

  const first = offer.parts[0]!.amount / 100;
  const totalAmount = pricingAmountToMinorUnits(
    pricing.totalAmount,
    "INR",
    "major",
  );
  const planId = crypto.randomUUID();
  const item = pricing.items[0]!;
  return {
    link: {
      planId,
      from: 1,
      to: 1,
      totalAmount,
      newPlan: {
        id: planId,
        userId,
        courseId,
        totalAmount,
        currency: "INR",
        parts: offer.parts,
      },
    },
    // The coupon's whole saving is on the first order, which redeems it.
    pricing: {
      ...pricing,
      subtotalAmount: first + pricing.discountAmount,
      totalAmount: first,
      items: [
        {
          ...item,
          unitPrice: first + item.discountAmount,
          finalAmount: first,
        },
      ],
    },
  };
}

/**
 * What a paid EMI order opens: notes the EMIs as paid and writes the grant.
 * The last EMI makes it an ordinary purchase of the whole course. Returns
 * the enrolment's period. Run inside the payment's transaction.
 */
export async function grantEmiOrder(
  database: Executor,
  order: { id: string; user_id: string },
  link: { planId: string; from: number; to: number },
  now: Date,
  resolveAccessExpiry: () => Promise<Date | null>,
): Promise<{ startedAt: Date; accessUntil: Date | null }> {
  const plan = await emiRepo.findPlan(database, link.planId);
  if (!plan) throw new Error(`EMI plan ${link.planId} is missing`);
  const taken = await emiRepo.markPartsPaid(database, {
    ...link,
    orderId: order.id,
  });
  // The payment was refused above when an EMI was paid already; a
  // transaction that got here anyway must not open or keep anything.
  if (taken !== link.to - link.from + 1) {
    throw new Error(`Order ${order.id} pays an EMI that is already paid`);
  }

  const startedAt = plan.started_at ? new Date(plan.started_at) : now;
  let accessUntil = plan.access_until ? new Date(plan.access_until) : null;
  if (!plan.started_at) {
    accessUntil = await resolveAccessExpiry();
    await emiRepo.startPlan(database, plan.id, {
      startedAt: now,
      accessUntil,
    });
  }

  const parts = await emiRepo.listParts(database, plan.id);
  const whole = link.to === parts.length;

  await insertAccessGrant(database, {
    id: crypto.randomUUID(),
    user_id: order.user_id,
    course_id: plan.course_id,
    order_id: order.id,
    status: "active",
    source: whole ? "purchase" : "emi",
    section_ids: whole
      ? null
      : parts.slice(0, link.to).flatMap((part) => part.section_ids),
    valid_from: startedAt,
    valid_until: accessUntil,
    created_at: now,
    updated_at: now,
  });
  return { startedAt, accessUntil };
}

/**
 * After a grant of an unfinished plan's order was handed back or given back
 * (a refund of something else, or one that failed): it opens only the EMIs
 * paid, not the whole course.
 */
export async function restoreEmiShare(
  database: Executor,
  orderId: string,
): Promise<void> {
  const paidPlan = await emiRepo.findPaidPlan(database, orderId);
  if (!paidPlan) return;
  const plan = (await emiRepo.findPlan(database, paidPlan.planId))!;
  const parts = await emiRepo.listParts(database, plan.id);
  if (parts.every((part) => part.paid_order_id)) return;
  await database
    .updateTable("access_grants")
    .set({
      source: "emi",
      section_ids: parts
        .filter((part) => part.paid_order_id)
        .flatMap((part) => part.section_ids),
      updated_at: new Date(),
    })
    .where("user_id", "=", plan.user_id)
    .where("course_id", "=", plan.course_id)
    .where("order_id", "in", paidPlan.orderIds)
    .execute();
}
