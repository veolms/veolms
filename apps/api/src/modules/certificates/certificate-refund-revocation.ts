import type { DatabaseExecutor } from "@veolms/database";

import { createAccessService } from "../access/index.ts";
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
 * Runs in the refund's transaction, after its access was taken away, so a
 * course the learner still holds (through another paid order, say) keeps
 * its certificate. `revoked_by` is left empty: nobody revoked it by hand.
 */
export async function revokeCertificatesForRefundedCourses(
  database: DatabaseExecutor,
  input: { userId: string; courseIds: Iterable<string> },
): Promise<void> {
  for (const courseId of new Set(input.courseIds)) {
    if (await accessService.hasActiveAccess(database, input.userId, courseId)) {
      continue;
    }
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
