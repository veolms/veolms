import type { DatabaseExecutor, ImageUploadKind } from "@veolms/database";

/**
 * The uploads whose address was handed out here (`image_uploads`). An
 * upload without a row is someone else's, or never existed: its file is
 * not read, not used and not deleted.
 */
export async function recordImageUpload(
  database: DatabaseExecutor,
  upload: { id: string; kind: ImageUploadKind; contentType: string },
): Promise<void> {
  await database
    .insertInto("image_uploads")
    .values({
      id: upload.id,
      kind: upload.kind,
      content_type: upload.contentType,
    })
    .execute();
}

export function findImageUpload(
  database: DatabaseExecutor,
  upload: { id: string; kind: ImageUploadKind; contentType: string },
) {
  return database
    .selectFrom("image_uploads")
    .select(["id", "completed_at"])
    .where("id", "=", upload.id)
    .where("kind", "=", upload.kind)
    .where("content_type", "=", upload.contentType)
    .executeTakeFirst();
}

/** The file is in use from here on, and never deleted. */
export async function completeImageUpload(
  database: DatabaseExecutor,
  id: string,
): Promise<void> {
  await database
    .updateTable("image_uploads")
    .set({ completed_at: new Date() })
    .where("id", "=", id)
    .where("completed_at", "is", null)
    .execute();
}
