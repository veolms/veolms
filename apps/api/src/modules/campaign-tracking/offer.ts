import { DEFAULT_OFFER_TITLE, type LinkOffer } from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import * as couponRepo from "../commerce/coupons/coupon.repository.ts";
import * as enrollmentRepo from "../commerce/enrollments/enrollment.repository.ts";
import * as orderRepo from "../commerce/orders/order.repository.ts";
import * as courseRepo from "../courses/course/course.repository.ts";
import { hasOffer } from "../links/links.campaign.ts";
import type { ActiveLink } from "./campaign-tracking.repository.ts";

type Coupon = NonNullable<
  Awaited<ReturnType<typeof couponRepo.findCouponById>>
>;

/** Uses of a coupon by unpaid orders of everyone but this person. */
async function heldByOthers(
  database: DatabaseExecutor,
  couponId: string,
  userId: string | null,
  now: Date,
): Promise<number> {
  const [all, own] = await Promise.all([
    orderRepo.countPendingOrdersUsingCoupon(database, { couponId, now }),
    userId
      ? orderRepo.countPendingOrdersUsingCoupon(database, {
          couponId,
          userId,
          now,
        })
      : 0,
  ]);
  return all - own;
}

async function couponState(
  database: DatabaseExecutor,
  coupon: Coupon,
  userId: string | null,
  now: Date,
): Promise<NonNullable<LinkOffer["coupon"]>["state"]> {
  if (!coupon.is_active || coupon.expires_at <= now) return "ended";
  // Checkout counts unpaid orders too. A person's own is not counted here or
  // in the per-user limit: checkout takes them back to it, coupon and all.
  if (
    coupon.global_usage_limit !== null &&
    (await couponRepo.countCouponRedemptionsGlobal(database, coupon.id)) +
      (await heldByOthers(database, coupon.id, userId, now)) >=
      coupon.global_usage_limit
  ) {
    return "ended";
  }
  if (coupon.starts_at > now) return "not_started";
  if (
    userId &&
    coupon.per_user_limit &&
    (await couponRepo.countCouponRedemptionsByUser(
      database,
      coupon.id,
      userId,
    )) >= coupon.per_user_limit
  ) {
    return "used";
  }
  return "active";
}

/** The only courses it is for: none when it is for bundles only. */
function couponCourses(coupon: Coupon): string[] | null {
  if (coupon.restricted_course_ids?.length) return coupon.restricted_course_ids;
  return coupon.restricted_bundle_ids?.length ? [] : null;
}

/** The course whose page the link opens, if it is one. */
async function linkedCourse(database: Kysely<Database>, destination: string) {
  const slug = /^\/courses\/([^/?#]+)/u.exec(destination)?.[1];
  return slug ? await courseRepo.findCourseBySlug(database, slug) : undefined;
}

/**
 * The amount the offer may promise: the linked course's own terms, else the
 * coupon's. None for another page when some course's terms differ.
 */
async function offerTerms(
  database: Kysely<Database>,
  coupon: Coupon,
  courseId: string | undefined,
): Promise<
  Pick<NonNullable<LinkOffer["coupon"]>, "discountType" | "discountValue">
> {
  const rules = await couponRepo.listCouponDiscountRules(database, coupon.id);
  const own = rules.find(
    (rule) => rule.target_type === "course" && rule.target_id === courseId,
  );
  const differs = (rule: (typeof rules)[number]) =>
    rule.discount_type !== coupon.discount_type ||
    Number(rule.discount_value) !== Number(coupon.discount_value);
  if (!courseId && rules.some(differs)) {
    return { discountType: null, discountValue: null };
  }
  return {
    discountType: (own ?? coupon).discount_type,
    discountValue: Number((own ?? coupon).discount_value),
  };
}

/** Whether this person already has the course. */
async function alreadyOwns(
  database: Kysely<Database>,
  courseId: string,
  userId: string,
): Promise<boolean> {
  const owned = await enrollmentRepo.listUserEnrolledCourseIds(
    database,
    userId,
  );
  return owned.includes(courseId);
}

/** What a link gives this person, or null when it gives nothing. */
export async function findOffer(
  database: Kysely<Database>,
  link: ActiveLink,
  userId: string | null,
  now = new Date(),
): Promise<LinkOffer | null> {
  if (!hasOffer(link)) return null;
  const coupon = link.coupon_id
    ? await couponRepo.findCouponById(database, link.coupon_id)
    : undefined;
  const course = await linkedCourse(database, link.destination);
  if (userId && course && (await alreadyOwns(database, course.id, userId))) {
    return null;
  }
  return {
    linkId: link.id,
    title: link.offer_title ?? DEFAULT_OFFER_TITLE,
    message: link.offer_message,
    celebration: link.celebration ?? "poppers",
    coupon: coupon
      ? {
          code: coupon.code,
          ...(await offerTerms(database, coupon, course?.id)),
          expiresAt: coupon.expires_at.toISOString(),
          courseIds: couponCourses(coupon),
          state: await couponState(database, coupon, userId, now),
        }
      : null,
  };
}
