import type { Executor } from "./repository.types.ts";
import { findMediaIdsUsedByBundles } from "../bundles/bundle.repository.ts";
import { findPaymentProofs } from "../payments/manual-payment.repository.ts";

/**
 * Which of these files a bundle or a payment's proof uses. For the course
 * clean-up, inside its transaction: they must not be deleted with a course.
 *
 * A proof counts only when the payer owns the file. The API takes any id as
 * proof, so a learner could otherwise keep a deleted course's files for ever.
 */
export async function listMediaIdsUsedByCommerce(
  database: Executor,
  files: ReadonlyArray<{ id: string; owner_id: string }>,
): Promise<string[]> {
  if (files.length === 0) return [];
  const ids = files.map((file) => file.id);
  const ownerOf = new Map(files.map((file) => [file.id, file.owner_id]));
  const bundlePictures = await findMediaIdsUsedByBundles(database, ids);
  const proofs = (await findPaymentProofs(database, ids))
    .filter((proof) => ownerOf.get(proof.proof_media_id!) === proof.user_id)
    .map((proof) => proof.proof_media_id);
  return [...bundlePictures, ...proofs].filter((id) => id !== null);
}
