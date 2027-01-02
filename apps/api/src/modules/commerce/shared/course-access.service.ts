import crypto from "node:crypto";
import * as quizPricingRepo from "../../quizzes/shared/quiz-pricing.repository.ts";
import * as workshopOrders from "../../workshops/workshop-orders.ts";
import type { AccessService } from "../../access/access.service.ts";
import { createAccessService } from "../../access/access.service.ts";
import { syncLinkedCourseAccess } from "../../access/linked-course-access.ts";
import {
  findAccessGrant,
  setAccessGrantValidUntil,
  setOrderGrantsHeld,
} from "../../access/access.repository.ts";
import {
  forgetHeldAccess,
  giveBackHeldAccess,
  listHeldWithoutCopy,
  saveHeldAccess,
} from "../../access/refund-held-access.ts";
import { revokeCertificatesForRefundedCourses } from "../../certificates/certificate-refund-revocation.ts";
import type { Executor } from "./repository.types.ts";
import { grantSectionIds } from "../../access/course-openness.ts";
import * as emiRepo from "../emi/emi.repository.ts";
import { grantEmiOrder, restoreEmiShare } from "../emi/emi.service.ts";
import * as courseConfigRepo from "../../courses/configuration/configuration.repository.ts";
import * as bundleRepo from "../bundles/bundle.repository.ts";
import * as enrollmentRepo from "../enrollments/enrollment.repository.ts";
import * as orderRepo from "../orders/order.repository.ts";
import * as orderItemCoursesRepo from "../orders/order-item-courses.repository.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface OrderRefLike {
  id: string;
  user_id: string;
}

export interface OrderItemRefLike {
  /**
   * The order item's own id. With it, a refunded bundle item releases the
   * courses that were noted for it when the order was fulfilled.
   */
  id?: string;
  item_type: "course" | "bundle" | "quiz" | "workshop";
  course_id: string | null;
  bundle_id: string | null;
  quiz_pricing_id?: string | null;
  workshop_id?: string | null;
}

/** An order item being fulfilled: the row itself, so what it grants can be noted against it. */
export interface FulfilledOrderItemLike extends OrderItemRefLike {
  id: string;
}

/**
 * Single shared owner of the "course access" write path, which always spans
 * two parallel tables — `access_grants` (via AccessService) and
 * `enrollments` — that were previously hand-synced across 4 separate call
 * sites (payment-reconciliation.service.ts, refund.service.ts,
 * refund-reconciliation.worker.ts, fulfillment/payment.worker.ts). Both
 * writes, and the course/bundle-item resolution loop that feeds them, now
 * live here exactly once, so a future edit to one table can't silently skip
 * the other.
 */
export interface CourseAccessService {
  /**
   * Grants access + creates an active enrollment for every course an order's
   * items resolve to (expanding bundle items to their member courses and fulfilling quizzes).
   * Returns the flat list of granted course IDs (callers use the count for
   * FinalizePaymentResult.enrollmentCount).
   *
   * Also notes, in `order_item_courses`, which courses each item granted:
   * a course item its course, a bundle item every course it holds right
   * now. That is the only record of what a bundle order was sold with (the
   * grant and the enrollment are one row per buyer and course, taken over
   * by each later purchase), and it is what lets two paid orders be
   * compared course by course. Written with the same executor as the grant,
   * so inside the caller's transaction; running this again for the same
   * order adds nothing and changes nothing already noted.
   */
  grantAccessForOrder(
    database: Executor,
    order: OrderRefLike,
    orderItems: FulfilledOrderItemLike[],
    validFrom?: Date,
  ): Promise<string[]>;

  /**
   * Revokes access_grants for the whole order and flips every course the
   * order resolves to (direct items + bundle-member courses + quizzes) to an enrollment
   * status of "revoked". The certificate of a course the buyer no longer
   * holds afterwards is revoked too (both revoke calls do this).
   */
  revokeAccessForOrder(database: Executor, order: OrderRefLike): Promise<void>;

  /**
   * Revokes access_grants and enrollments specifically for a single refunded order item
   * (expanding bundle item courses if the refunded item was a bundle).
   *
   * A bundle item releases the courses it granted when the order was
   * fulfilled (`order_item_courses`), whatever the bundle holds today: a
   * course added to the bundle since was never given by this order and is
   * left alone, and one removed since is still released. Only a bundle item
   * with nothing noted (an order paid before that record was kept, or a
   * caller that does not pass the item's id) falls back to the bundle's
   * courses as they are now.
   */
  revokeAccessForOrderItem(
    database: Executor,
    order: OrderRefLike,
    item: OrderItemRefLike,
  ): Promise<void>;

  /**
   * While a refund the gateway accepted has not been completed, the access
   * it will take away is held (`suspended`): the learner cannot go on
   * using what they are being paid back for. `item` null: the whole
   * order. A course the buyer also holds through another paid order is
   * handed to that order, as a refund would. The access is kept as it was
   * (`refund_held_access`): something else may write over its row meanwhile.
   */
  holdAccessForRefund(
    database: Executor,
    order: OrderRefLike,
    item: OrderItemRefLike | null,
  ): Promise<void>;

  /**
   * Gives back what holdAccessForRefund held, when the refund failed. The
   * refund completing takes it away instead (both revoke calls do this).
   * `waitingItems`: what other refunds of the order still hold. Returns the
   * courses no copy was kept of, which may not have come back.
   */
  releaseRefundHold(
    database: Executor,
    order: OrderRefLike,
    waitingItems?: readonly OrderItemRefLike[],
  ): Promise<string[]>;

  /**
   * Ends the access an order gives to one course without looking for
   * another order to take it over: the learner is leaving the course, not
   * being refunded.
   */
  withdrawCourseFromOrder(
    database: Executor,
    order: OrderRefLike,
    courseId: string,
  ): Promise<void>;
}

export function createCourseAccessService({
  accessService = createAccessService(),
}: {
  accessService?: AccessService;
} = {}): CourseAccessService {
  /**
   * When a purchase of this course stops granting access: the course's
   * access rule decides. "Fixed duration" means N days from the purchase;
   * anything else is lifetime (null). The rule used to be stored, shown and
   * validated at publish time but never applied, so a "90 days" course
   * granted lifetime access.
   */
  async function resolveAccessExpiry(
    database: Executor,
    courseId: string,
    from: Date,
  ): Promise<Date | null> {
    const rule = await courseConfigRepo.findAccessRuleByCourseId(
      database,
      courseId,
    );
    if (
      rule?.duration_type === "fixed_duration" &&
      rule.duration_days &&
      rule.duration_days > 0
    ) {
      return new Date(from.getTime() + rule.duration_days * DAY_MS);
    }
    return null;
  }

  /**
   * When the access another paid order gives to a course ends, now that
   * the order holding the grant is refunded. The grant took the refunded
   * order's period, which may be later than the other order's own: that
   * one is worked out from when it was paid, under the course's access
   * rule, and the grant never ends later than it already did. An extension
   * staff gave still holds. Undefined: lifetime.
   *
   * When a lifetime grant meets a fixed-length rule (the rule changed
   * between the two purchases), the lifetime is kept.
   */
  async function successorAccessEnd(
    database: Executor,
    grant: {
      valid_until: Date | null;
      extended_until: Date | null;
      extended_lifetime: boolean;
    },
    courseId: string,
    successorPaidAt: Date | null,
  ): Promise<Date | null> {
    if (grant.extended_lifetime) return null;
    let end = grant.valid_until ? new Date(grant.valid_until) : null;
    if (end && successorPaidAt) {
      const ownEnd = await resolveAccessExpiry(
        database,
        courseId,
        new Date(successorPaidAt),
      );
      if (ownEnd && ownEnd < end) end = ownEnd;
    }
    if (end && grant.extended_until && new Date(grant.extended_until) > end) {
      end = new Date(grant.extended_until);
    }
    return end;
  }

  /**
   * Stops an order from providing a course. If the buyer still holds the
   * course through another paid order, the grant and enrollment are handed
   * to that order and access continues until that order's own period ends
   * ("handed_over"). If that period has ended already, they are revoked,
   * though the course was the learner's ("ended"). Otherwise they are
   * revoked ("revoked").
   */
  async function releaseCourseFromOrder(
    database: Executor,
    order: OrderRefLike,
    courseId: string,
  ): Promise<"handed_over" | "ended" | "revoked"> {
    const successor = await orderRepo.findOtherPaidOrderCoveringCourse(
      database,
      { userId: order.user_id, courseId, excludeOrderId: order.id },
    );

    let ended = false;
    if (successor) {
      const grant = await findAccessGrant(database, order.user_id, courseId);
      if (grant?.order_id === order.id) {
        const end = await successorAccessEnd(
          database,
          grant,
          courseId,
          successor.paid_at,
        );
        ended = end !== null && end.getTime() <= Date.now();
        if (!ended) {
          await setAccessGrantValidUntil(database, {
            orderId: order.id,
            courseId,
            validUntil: end,
          });
          await enrollmentRepo.setEnrollmentAccessEnd(database, {
            orderId: order.id,
            courseId,
            accessExpiresAt: end,
          });
        }
      }
    }

    if (successor && !ended) {
      const viaBundle = successor.item_type === "bundle";
      await accessService.reassignGrantToOrder(database, {
        fromOrderId: order.id,
        courseId,
        toOrderId: successor.order_id,
        source: viaBundle ? "bundle_purchase" : "purchase",
      });
      await enrollmentRepo.reassignEnrollmentOrder(database, {
        fromOrderId: order.id,
        courseId,
        toOrderId: successor.order_id,
        source: viaBundle ? "bundle_purchase" : "direct_purchase",
      });
      await restoreEmiShare(database, successor.order_id);
      return "handed_over";
    }

    await accessService.revokeAccessForOrderCourse(
      database,
      order.id,
      courseId,
    );
    await enrollmentRepo.revokeEnrollmentsForOrderCourse(
      database,
      order.id,
      courseId,
    );
    return ended ? "ended" : "revoked";
  }

  async function grantAccessForOrder(
    database: Executor,
    order: OrderRefLike,
    orderItems: FulfilledOrderItemLike[],
    validFrom?: Date,
  ): Promise<string[]> {
    const now = validFrom ?? new Date();
    const enrolledCourseIds: string[] = [];
    const granted: orderItemCoursesRepo.OrderItemCourseRecord[] = [];
    const noteGranted = (item: FulfilledOrderItemLike, courseId: string) => {
      granted.push({
        order_item_id: item.id,
        order_id: order.id,
        user_id: order.user_id,
        course_id: courseId,
        granted_at: now,
      });
    };

    const emi = await emiRepo.findOrderEmi(database, order.id);
    for (const item of orderItems) {
      if (emi && item.item_type === "course" && item.course_id) {
        const courseId = item.course_id;
        const { startedAt, accessUntil } = await grantEmiOrder(
          database,
          order,
          emi,
          now,
          () => resolveAccessExpiry(database, courseId, now),
        );
        await enrollmentRepo.insertEnrollment(database, {
          id: crypto.randomUUID(),
          user_id: order.user_id,
          course_id: courseId,
          order_id: order.id,
          status: "active",
          source: "direct_purchase",
          access_starts_at: startedAt,
          access_expires_at: accessUntil,
          created_at: now,
          updated_at: now,
        });
        enrolledCourseIds.push(courseId);
        noteGranted(item, courseId);
      } else if (item.item_type === "course" && item.course_id) {
        const expiresAt = await resolveAccessExpiry(
          database,
          item.course_id,
          now,
        );
        await accessService.grantAccess(database, {
          userId: order.user_id,
          courseId: item.course_id,
          orderId: order.id,
          source: "purchase",
          validFrom: now,
          validUntil: expiresAt,
        });
        await enrollmentRepo.insertEnrollment(database, {
          id: crypto.randomUUID(),
          user_id: order.user_id,
          course_id: item.course_id,
          order_id: order.id,
          status: "active",
          source: "direct_purchase",
          access_starts_at: now,
          access_expires_at: expiresAt,
          created_at: now,
          updated_at: now,
        });
        enrolledCourseIds.push(item.course_id);
        noteGranted(item, item.course_id);
      } else if (item.item_type === "bundle" && item.bundle_id) {
        const bundleCourses = await bundleRepo.listBundleCourses(
          database,
          item.bundle_id,
        );
        for (const bc of bundleCourses) {
          const expiresAt = await resolveAccessExpiry(
            database,
            bc.course_id,
            now,
          );
          await accessService.grantAccess(database, {
            userId: order.user_id,
            courseId: bc.course_id,
            orderId: order.id,
            source: "bundle_purchase",
            validFrom: now,
            validUntil: expiresAt,
          });
          await enrollmentRepo.insertEnrollment(database, {
            id: crypto.randomUUID(),
            user_id: order.user_id,
            course_id: bc.course_id,
            order_id: order.id,
            status: "active",
            source: "bundle_purchase",
            access_starts_at: now,
            access_expires_at: expiresAt,
            created_at: now,
            updated_at: now,
          });
          enrolledCourseIds.push(bc.course_id);
          noteGranted(item, bc.course_id);
        }
      } else if (item.item_type === "quiz" && item.quiz_pricing_id) {
        const offering = await quizPricingRepo.findPricingById(
          database,
          item.quiz_pricing_id,
        );
        if (offering) {
          await quizPricingRepo.upsertGrant(database, {
            id: crypto.randomUUID(),
            user_id: order.user_id,
            course_id: offering.course_id,
            order_id: order.id,
            status: "active",
            source: "purchase",
            valid_from: now,
            valid_until: null,
            created_at: now,
            updated_at: now,
          });
          // Deliberately not added to enrolledCourseIds: a quiz purchase is
          // not a course enrollment.
        }
      } else if (item.item_type === "workshop" && item.workshop_id) {
        // A paid registration; the workshop tells the buyer itself.
        await workshopOrders.registerFromOrder(database, {
          workshopId: item.workshop_id,
          userId: order.user_id,
          orderId: order.id,
          now,
        });
      }
    }

    await orderItemCoursesRepo.recordOrderItemCourses(database, granted);
    // Linked courses come with the courses bought; the order names only
    // what was bought.
    await syncLinkedCourseAccess(database, [order.user_id]);

    return enrolledCourseIds;
  }

  /** The courses a refunded item takes: see revokeAccessForOrderItem. */
  async function courseIdsOfItem(
    database: Executor,
    item: OrderItemRefLike,
  ): Promise<string[]> {
    if (item.item_type === "course" && item.course_id) return [item.course_id];
    if (item.item_type !== "bundle" || !item.bundle_id) return [];
    const grantedCourseIds = item.id
      ? await orderItemCoursesRepo.listCourseIdsGrantedByOrderItem(
          database,
          item.id,
        )
      : [];
    return grantedCourseIds.length > 0
      ? grantedCourseIds
      : (await bundleRepo.listBundleCourses(database, item.bundle_id)).map(
          (bc) => bc.course_id,
        );
  }

  /**
   * Refunding one EMI ends the whole plan's access, whichever of its orders
   * the course's row points to.
   */
  async function ordersOfPlan(
    database: Executor,
    order: OrderRefLike,
  ): Promise<OrderRefLike[]> {
    const plan = await emiRepo.findPaidPlan(database, order.id);
    return plan
      ? plan.orderIds.map((id) => ({ id, user_id: order.user_id }))
      : [order];
  }

  /** Holds the quiz pass a quiz item bought; nothing for other items. */
  async function holdQuizPassOfItem(
    database: Executor,
    order: OrderRefLike,
    item: OrderItemRefLike,
  ): Promise<void> {
    if (item.item_type !== "quiz" || !item.quiz_pricing_id) return;
    const offering = await quizPricingRepo.findPricingById(
      database,
      item.quiz_pricing_id,
    );
    if (!offering) return;
    await quizPricingRepo.setOrderQuizGrantsHeld(database, {
      orderId: order.id,
      courseId: offering.course_id,
      held: true,
    });
  }

  async function holdAccessForRefund(
    database: Executor,
    order: OrderRefLike,
    item: OrderItemRefLike | null,
  ): Promise<void> {
    const orders = await ordersOfPlan(database, order);
    // A plan's order has one item, the course, and so is all of it.
    for (const one of orders) {
      await holdOrder(database, one, orders.length > 1 ? null : item);
    }
  }

  async function holdOrder(
    database: Executor,
    order: OrderRefLike,
    item: OrderItemRefLike | null,
  ): Promise<void> {
    const courseIds = item
      ? await courseIdsOfItem(database, item)
      : [
          ...new Set([
            ...(await accessService.listActiveCourseIdsForOrder(
              database,
              order.id,
            )),
            ...(await enrollmentRepo.listActiveEnrollmentCourseIdsByOrderId(
              database,
              order.id,
            )),
          ]),
        ];
    await saveHeldAccess(database, order.id, courseIds);
    for (const courseId of courseIds) {
      const successor = await orderRepo.findOtherPaidOrderCoveringCourse(
        database,
        { userId: order.user_id, courseId, excludeOrderId: order.id },
      );
      // Handed over now, as the refund will: kept by the learner.
      if (successor) {
        await releaseCourseFromOrder(database, order, courseId);
      }
    }
    await setOrderGrantsHeld(database, {
      orderId: order.id,
      courseIds,
      held: true,
    });
    await enrollmentRepo.setOrderEnrollmentsHeld(database, {
      orderId: order.id,
      courseIds,
      held: true,
    });
    // The quiz pass: the whole order's, or the one a quiz item bought.
    if (!item) {
      await quizPricingRepo.setOrderQuizGrantsHeld(database, {
        orderId: order.id,
        held: true,
      });
    } else {
      await holdQuizPassOfItem(database, order, item);
    }
    await syncLinkedCourseAccess(database, [order.user_id]);
  }

  /** Makes held rows live again; `courseIds` undefined: all of the order's. */
  async function unhold(
    database: Executor,
    order: OrderRefLike,
    courseIds?: readonly string[],
  ): Promise<void> {
    await setOrderGrantsHeld(database, {
      orderId: order.id,
      ...(courseIds ? { courseIds } : {}),
      held: false,
    });
    await enrollmentRepo.setOrderEnrollmentsHeld(database, {
      orderId: order.id,
      ...(courseIds ? { courseIds } : {}),
      held: false,
    });
  }

  async function releaseRefundHold(
    database: Executor,
    order: OrderRefLike,
    waitingItems: readonly OrderItemRefLike[] = [],
  ): Promise<string[]> {
    const plan = await emiRepo.findPaidPlan(database, order.id);
    if (!plan) return await releaseOrderHold(database, order, waitingItems);
    // Another EMI of the plan is still going back: everything stays held.
    if (await emiRepo.isPlanRefunded(database, plan.planId)) return [];
    // A whole course staff gave, before the refund or while it waited, is
    // not cut down to the EMIs paid.
    const { course_id: courseId } = (await emiRepo.findPlan(
      database,
      plan.planId,
    ))!;
    const grant = await findAccessGrant(database, order.user_id, courseId);
    const wasGiven =
      grant !== undefined &&
      grant !== null &&
      grant.source !== "emi" &&
      grantSectionIds(grant) === null;
    const withoutCopy: string[] = [];
    for (const one of await ordersOfPlan(database, order)) {
      withoutCopy.push(...(await releaseOrderHold(database, one, [])));
    }
    if (!wasGiven) {
      await restoreEmiShare(database, order.id);
      await syncLinkedCourseAccess(database, [order.user_id], {
        isHoldReleased: true,
      });
    }
    return [...new Set(withoutCopy)];
  }

  async function releaseOrderHold(
    database: Executor,
    order: OrderRefLike,
    waitingItems: readonly OrderItemRefLike[],
  ): Promise<string[]> {
    const stillHeld: string[] = [];
    for (const item of waitingItems) {
      stillHeld.push(...(await courseIdsOfItem(database, item)));
    }
    const withoutCopy = await listHeldWithoutCopy(database, order);
    await giveBackHeldAccess(database, order.id, stillHeld);
    // Held before copies were kept: live again as they are.
    const rest = {
      orderId: order.id,
      exceptCourseIds: stillHeld,
      held: false,
    };
    await setOrderGrantsHeld(database, rest);
    await enrollmentRepo.setOrderEnrollmentsHeld(database, rest);
    await quizPricingRepo.setOrderQuizGrantsHeld(database, {
      orderId: order.id,
      held: false,
    });
    for (const item of waitingItems) {
      await holdQuizPassOfItem(database, order, item);
    }
    await syncLinkedCourseAccess(database, [order.user_id], {
      isHoldReleased: true,
    });
    return withoutCopy.filter((courseId) => !stillHeld.includes(courseId));
  }

  async function revokeAccessForOrder(
    database: Executor,
    order: OrderRefLike,
  ): Promise<void> {
    for (const one of await ordersOfPlan(database, order)) {
      await revokeOrder(database, one);
    }
  }

  async function revokeOrder(
    database: Executor,
    order: OrderRefLike,
  ): Promise<void> {
    // Held while the refund waited at the gateway: live again for a moment,
    // so it is handed over or revoked like any other row below.
    await unhold(database, order);
    await forgetHeldAccess(database, order.id);
    // Course by course, so a course the buyer also holds through another
    // paid order is handed to that order instead of being taken away.
    const courseIds = new Set([
      ...(await accessService.listActiveCourseIdsForOrder(database, order.id)),
      ...(await enrollmentRepo.listActiveEnrollmentCourseIdsByOrderId(
        database,
        order.id,
      )),
    ]);
    // Courses the learner keeps a paid order for whose access ended: a
    // certificate earned under it stays.
    const ended = new Set<string>();
    for (const courseId of courseIds) {
      if ((await releaseCourseFromOrder(database, order, courseId)) === "ended")
        ended.add(courseId);
    }

    // Anything still tied to the order (rows that were not active).
    await accessService.revokeAccessForOrder(database, order.id);
    await enrollmentRepo.revokeEnrollmentsByOrderId(database, order.id);
    await quizPricingRepo.revokeGrantsByOrderId(database, order.id);
    await workshopOrders.cancelRegistrationsByOrder(
      database,
      order.id,
      null,
      new Date(),
    );
    await syncLinkedCourseAccess(database, [order.user_id]);
    // Refunded: a course no longer held takes its certificate with it.
    await revokeCertificatesForRefundedCourses(database, {
      userId: order.user_id,
      courseIds,
      keepCourseIds: ended,
    });
  }

  async function revokeAccessForOrderItem(
    database: Executor,
    order: OrderRefLike,
    item: OrderItemRefLike,
  ): Promise<void> {
    // A plan's order has one item, the course.
    if ((await ordersOfPlan(database, order)).length > 1) {
      return await revokeAccessForOrder(database, order);
    }
    const releasedCourseIds: string[] = [];
    const ended = new Set<string>();
    const heldCourseIds = await courseIdsOfItem(database, item);
    await unhold(database, order, heldCourseIds);
    await forgetHeldAccess(database, order.id, heldCourseIds);
    if (item.item_type === "course" && item.course_id) {
      if (
        (await releaseCourseFromOrder(database, order, item.course_id)) ===
        "ended"
      ) {
        ended.add(item.course_id);
      }
      releasedCourseIds.push(item.course_id);
    } else if (item.item_type === "bundle" && item.bundle_id) {
      const grantedCourseIds = item.id
        ? await orderItemCoursesRepo.listCourseIdsGrantedByOrderItem(
            database,
            item.id,
          )
        : [];
      const courseIds =
        grantedCourseIds.length > 0
          ? grantedCourseIds
          : (await bundleRepo.listBundleCourses(database, item.bundle_id)).map(
              (bc) => bc.course_id,
            );
      for (const courseId of courseIds) {
        if (
          (await releaseCourseFromOrder(database, order, courseId)) === "ended"
        ) {
          ended.add(courseId);
        }
      }
      releasedCourseIds.push(...courseIds);
    } else if (item.item_type === "quiz" && item.quiz_pricing_id) {
      const offering = await quizPricingRepo.findPricingById(
        database,
        item.quiz_pricing_id,
      );
      if (offering) {
        await quizPricingRepo.revokeGrantForOrderCourse(database, {
          orderId: order.id,
          courseId: offering.course_id,
        });
      }
    } else if (item.item_type === "workshop" && item.workshop_id) {
      await workshopOrders.cancelRegistrationsByOrder(
        database,
        order.id,
        item.workshop_id,
        new Date(),
      );
    }
    await syncLinkedCourseAccess(database, [order.user_id]);
    await revokeCertificatesForRefundedCourses(database, {
      userId: order.user_id,
      courseIds: releasedCourseIds,
      keepCourseIds: ended,
    });
  }

  async function withdrawCourseFromOrder(
    database: Executor,
    order: OrderRefLike,
    courseId: string,
  ): Promise<void> {
    await accessService.revokeAccessForOrderCourse(
      database,
      order.id,
      courseId,
    );
    await enrollmentRepo.revokeEnrollmentsForOrderCourse(
      database,
      order.id,
      courseId,
    );
    await syncLinkedCourseAccess(database, [order.user_id]);
  }

  return {
    grantAccessForOrder,
    revokeAccessForOrder,
    revokeAccessForOrderItem,
    holdAccessForRefund,
    releaseRefundHold,
    withdrawCourseFromOrder,
  };
}
