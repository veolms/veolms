/**
 * A picture of a learner's Notion paste, fetched by the owner's import
 * (`importNotionImage`: Notion's hosts only, at most 3 redirects, 10 MB,
 * 10 seconds), unchanged. SVG comes back as text, for the note's document
 * to hold. Any other picture is handed to `storeAttachment`, which keeps it
 * as the learner's own discussion upload; the answer names the upload by
 * its id, as a note's document does, and carries its summary.
 */
import type {
  ImportLearnerNoteImageResponse,
  ImportNotionImageRequest,
  LearningThreadAttachmentSummary,
} from "@veolms/contracts";

import {
  importNotionImage,
  type StoredNotionImage,
} from "../../../courses/index.ts";

export interface LearnerNoteImageImportDeps {
  fetch: typeof fetch;
  storeAttachment: (
    image: StoredNotionImage,
  ) => Promise<LearningThreadAttachmentSummary>;
}

export async function importLearnerNoteImage(
  request: Pick<ImportNotionImageRequest, "blockId" | "spaceId" | "source">,
  deps: LearnerNoteImageImportDeps,
): Promise<ImportLearnerNoteImageResponse> {
  let attachment: LearningThreadAttachmentSummary | undefined;
  const answer = await importNotionImage(request, {
    fetch: deps.fetch,
    async storeImage(image) {
      attachment = await deps.storeAttachment(image);
      return { mediaId: attachment.id };
    },
  });
  if (answer.kind === "svg") return answer;
  // A "media" answer is given only once `storeImage` has stored the picture.
  return { kind: "media", mediaId: answer.mediaId, attachment: attachment! };
}
