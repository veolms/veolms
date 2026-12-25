import { DEFAULT_OFFER_TITLE, type LinkOffer } from "@veolms/contracts";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely } from "kysely";

import * as couponRepo from "../commerce/coupons/coupon.repository.ts";
import * as enrollmentRepo from "../commerce/enrollments/enrollment.repository.ts";
import * as courseRepo from "../courses/course/course.repository.ts";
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
  if (
    coupon.global_usage_limit !== null &&
    (await couponRepo.countCouponRedemptionsGlobal(database, coupon.id)) >=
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

/** Whether the link opens a course this person already has. */
async function alreadyOwns(
  database: Kysely<Database>,
  destination: string,
  userId: string,
): Promise<boolean> {
  const slug = /^\/courses\/([^/?#]+)/u.exec(destination)?.[1];
  if (!slug) return false;
  const course = await courseRepo.findCourseBySlug(database, slug);
  if (!course) return false;
  const owned = await enrollmentRepo.listUserEnrolledCourseIds(
    database,
    userId,
  );
  return owned.includes(course.id);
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
  if (userId && (await alreadyOwns(database, link.destination, userId))) {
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
          discountType: coupon.discount_type,
          discountValue: Number(coupon.discount_value),
          expiresAt: coupon.expires_at.toISOString(),
          courseIds: couponCourses(coupon),
          state: await couponState(database, coupon, userId, now),
        }
      : null,
  };
}
