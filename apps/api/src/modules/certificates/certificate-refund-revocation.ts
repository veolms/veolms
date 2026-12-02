import type { DatabaseExecutor } from "@veolms/database";

import { createAccessService, isOpenFreeCourse } from "../access/index.ts";
import * as repository from "./certificates.repository.ts";

const accessService = createAccessService();

/** What staff see as the reason; the public page never shows it. */
export const REFUND_REVOKE_REASON = "Refunded";

/**
 * A refund that takes a course away also revokes the learner's certificate
 * for it, as staff would by hand: the public check (`/verify/<code>`) then
 * says "revoked" and the owner can no longer download it. Staff can restore
 * it.
 *
 * The courses looked at are the refunded ones and the courses they opened
 * through a link (`course_links`): a refund ends that linked access too.
 * A certificate stays while the learner may still take the whole course: a
 * live grant to all of it (through another paid order, say), or a
 * published free course open to everyone. Holding only part of it (a link
 * that opens some sections, after the upgrade to the whole was refunded)
 * is not enough: nobody holding part of a course is certified for all of
 * it. `keepCourseIds` are courses the learner still holds a paid order for
 * whose access has ended on its own: a certificate earned under it stays,
 * as it does when access runs out.
 *
 * Runs in the refund's transaction, after its access was taken away.
 * `revoked_by` is left empty: nobody revoked it by hand.
 */
export async function revokeCertificatesForRefundedCourses(
  database: DatabaseExecutor,
  input: {
    userId: string;
    courseIds: Iterable<string>;
    keepCourseIds?: ReadonlySet<string>;
  },
): Promise<void> {
  const refunded = [...new Set(input.courseIds)];
  if (refunded.length === 0) return;
  const linked = await database
    .selectFrom("course_links")
    .select("linked_course_id")
    .where("course_id", "in", refunded)
    .execute();
  const courseIds = [
    ...new Set([...refunded, ...linked.map((row) => row.linked_course_id)]),
  ];
  const facts = await database
    .selectFrom("courses as c")
    .leftJoin("course_pricing as p", "p.course_id", "c.id")
    .leftJoin("course_access_rules as r", "r.course_id", "c.id")
    .select(["c.id", "c.status", "p.pricing_type", "r.access_type"])
    .where("c.id", "in", courseIds)
    .execute();
  const openToAll = new Set(
    facts
      .filter((row) => row.status === "published" && isOpenFreeCourse(row))
      .map((row) => row.id),
  );

  for (const courseId of courseIds) {
    if (input.keepCourseIds?.has(courseId) || openToAll.has(courseId)) {
      continue;
    }
    const scope = await accessService.getAccessScope(
      database,
      input.userId,
      courseId,
    );
    if (scope && scope.sectionIds === null) continue;
    // The lock issuing takes, so a claim running now cannot slip past.
    await repository.lockLearnerCourse(database, input.userId, courseId);
    const certificate = await repository.findActiveCertificateForLearner(
      database,
      input.userId,
      courseId,
    );
    if (!certificate) continue;
    await repository.markRevoked(database, certificate.id, {
      revokedBy: null,
      reason: REFUND_REVOKE_REASON,
      at: new Date(),
    });
    await repository.insertEvent(database, {
      certificateId: certificate.id,
      type: "revoked",
      actorId: null,
      data: { reason: REFUND_REVOKE_REASON, refund: true },
    });
  }
}
