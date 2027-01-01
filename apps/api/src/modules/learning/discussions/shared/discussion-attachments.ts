import type { DatabaseExecutor } from "@veolms/database";
import type {
  AttachmentKind,
  LearningThreadAttachmentSummary,
} from "@veolms/contracts";
import type { S3StorageService } from "@veolms/storage";
import { httpError } from "../../../../lib/errors.ts";
import { getCdnDeliveryUrl } from "../../../../services/cdn-delivery.ts";
import { getAttachmentDimensionFields } from "./discussion-attachment-metadata.ts";
import { createDiscussionRepository } from "./discussion.repository.ts";

const discussionRepo = createDiscussionRepository();

/** The attachment columns a thread or reply response is built from. */
export interface DiscussionAttachmentRow {
  id: string;
  kind: AttachmentKind;
  file_name: string;
  storage_key: string;
  file_url: string;
  mime_type: string;
  file_size: number;
  /** Read for the stored width and height only; never sent as it is. */
  metadata: unknown;
}

/**
 * The ready attachments of the given threads or replies, grouped by the post
 * they belong to and in upload order.
 */
export async function listReadyAttachments(
  db: DatabaseExecutor,
  targetType: "thread" | "reply",
  targetIds: readonly string[],
): Promise<Map<string, DiscussionAttachmentRow[]>> {
  const byTargetId = new Map<string, DiscussionAttachmentRow[]>();
  if (targetIds.length === 0) return byTargetId;

  const rows = await discussionRepo.listReadyAttachmentRows(
    db,
    targetType,
    targetIds,
  );

  for (const { target_id: targetId, ...attachment } of rows) {
    if (!targetId) continue;
    const group = byTargetId.get(targetId);
    if (group) group.push(attachment);
    else byTargetId.set(targetId, [attachment]);
  }
  return byTargetId;
}

/**
 * The files of a post after an edit that added `addedIds`. One that could
 * not be added refuses the edit, so its author hears of it. One already in
 * this post is fine: the same edit may be sent again when its answer was lost.
 */
export async function listAttachmentsAfterEdit(
  db: DatabaseExecutor,
  targetType: "thread" | "reply",
  targetId: string,
  addedIds: readonly string[] = [],
): Promise<DiscussionAttachmentRow[]> {
  const byTarget = await listReadyAttachments(db, targetType, [targetId]);
  const attachments = byTarget.get(targetId) ?? [];
  const attachedIds = new Set(attachments.map((it) => it.id));
  const missing = addedIds.find((id) => !attachedIds.has(id.toLowerCase()));
  if (missing) {
    throw httpError(
      400,
      "INVALID_ATTACHMENT",
      `Attachment ${missing} is unavailable or already attached elsewhere`,
    );
  }
  return attachments;
}

export function presentDiscussionAttachment(
  attachment: DiscussionAttachmentRow,
  storage?: S3StorageService,
): LearningThreadAttachmentSummary {
  return {
    id: attachment.id,
    kind: attachment.kind,
    fileName: attachment.file_name,
    fileUrl: storage
      ? getCdnDeliveryUrl(storage, attachment.storage_key).url
      : attachment.file_url,
    mimeType: attachment.mime_type,
    fileSize: Number(attachment.file_size || 0),
    ...getAttachmentDimensionFields(attachment.metadata),
  };
}
