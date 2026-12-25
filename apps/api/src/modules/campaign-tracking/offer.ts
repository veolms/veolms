import { DEFAULT_OFFER_TITLE, type LinkOffer } from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import * as couponRepo from "../commerce/coupons/coupon.repository.ts";
import {
  couponCourseIds,
  couponCoursePrices,
  highestPercentOff,
  ratesDiffer,
} from "../commerce/coupons/course-savings.ts";
import * as enrollmentRepo from "../commerce/enrollments/enrollment.repository.ts";
import * as orderRepo from "../commerce/orders/order.repository.ts";
import * as courseRepo from "../courses/course/course.repository.ts";
import { listPublishedCoursePrices } from "../courses/index.ts";
import { hasOffer } from "../links/links.campaign.ts";
import type { ActiveLink } from "./campaign-tracking.repository.ts";

type Coupon = NonNullable<
  Awaited<ReturnType<typeof couponRepo.findCouponById>>
>;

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
      (await orderRepo.countPendingOrdersUsingCoupon(database, {
        couponId: coupon.id,
        exceptUserId: userId ?? undefined,
        now,
      })) >=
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

/** The course whose page the link opens, if it is one. */
async function linkedCourse(database: Kysely<Database>, destination: string) {
  const slug = /^\/courses\/([^/?#]+)/u.exec(destination)?.[1];
  return slug ? await courseRepo.findCourseBySlug(database, slug) : undefined;
}

/**
 * The amount the offer may promise: the linked course's own terms, else the
 * coupon's; on another page, when some course's terms differ, the highest
 * saving. With it, what every course costs with the coupon.
 */
async function offerTerms(
  database: Kysely<Database>,
  coupon: Coupon,
  courseId: string | undefined,
): Promise<
  Pick<
    NonNullable<LinkOffer["coupon"]>,
    "discountType" | "discountValue" | "upToPercent" | "coursePrices"
  >
> {
  const [rules, courses] = await Promise.all([
    couponRepo.listCouponDiscountRules(database, coupon.id),
    listPublishedCoursePrices(database),
  ]);
  const coursePrices = couponCoursePrices(coupon, rules, courses);
  const own = rules.find(
    (rule) => rule.target_type === "course" && rule.target_id === courseId,
  );
  if (!courseId && ratesDiffer(coupon, rules)) {
    return {
      discountType: null,
      discountValue: null,
      upToPercent: highestPercentOff(coursePrices),
      coursePrices,
    };
  }
  return {
    upToPercent: null,
    coursePrices,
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
          courseIds: couponCourseIds(coupon),
          state: await couponState(database, coupon, userId, now),
        }
      : null,
  };
}
