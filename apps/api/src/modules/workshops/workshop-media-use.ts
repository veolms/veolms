import type { DatabaseExecutor } from "@veolms/database";
import { findMediaIdsUsedAsWorkshopCover } from "./workshops.repository.ts";

/**
 * Which of these pictures a workshop's cover uses. For the course clean-up,
 * inside its transaction: they must not be deleted with a course.
 */
export async function listMediaIdsUsedByWorkshops(
  database: DatabaseExecutor,
  mediaIds: string[],
): Promise<string[]> {
  if (mediaIds.length === 0) return [];
  const used = await findMediaIdsUsedAsWorkshopCover(database, mediaIds);
  return used.filter((id) => id !== null);
}
