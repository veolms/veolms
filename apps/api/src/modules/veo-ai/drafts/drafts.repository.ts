import type { DatabaseExecutor } from "@veolms/database";
import type { ToolActor } from "../tools/registry.ts";

/** A draft an AI app saved, and where it came from. */
export interface KeptDraft {
  kind: "quiz" | "note" | "lab";
  courseId: string;
  lessonId: string;
  /** The quiz or lab; for notes, the lesson. */
  itemId: string;
  sources: { item: string; from: number; to: number }[];
  /** Made from the notes alone: the lecture had no transcript. */
  withoutTranscript: boolean;
  /** The notes draft it replaces, as it was. */
  previous?: unknown;
}

/** Replaced notes are kept for this many saves of a lesson. */
const KEPT_COPIES = 5;

export async function insertDraft(
  database: DatabaseExecutor,
  actor: Pick<ToolActor, "id" | "connectionId">,
  draft: KeptDraft,
): Promise<string> {
  const { id } = await database
    .insertInto("veo_ai_drafts")
    .values({
      user_id: actor.id,
      connection_id: actor.connectionId ?? null,
      kind: draft.kind,
      course_id: draft.courseId,
      lesson_id: draft.lessonId,
      item_id: draft.itemId,
      sources: JSON.stringify(draft.sources),
      without_transcript: draft.withoutTranscript,
      previous: draft.previous ? JSON.stringify(draft.previous) : null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  if (draft.previous)
    await database
      .updateTable("veo_ai_drafts")
      .set({ previous: null })
      .where("lesson_id", "=", draft.lessonId)
      .where("previous", "is not", null)
      .where("id", "not in", (eb) =>
        eb
          .selectFrom("veo_ai_drafts as newest")
          .select("newest.id")
          .where("newest.lesson_id", "=", draft.lessonId)
          .where("newest.previous", "is not", null)
          .orderBy("newest.created_at", "desc")
          .limit(KEPT_COPIES),
      )
      .execute();
  return id;
}

/** Takes the row back when the save it was made for failed. */
export async function deleteDraft(
  database: DatabaseExecutor,
  id: string,
): Promise<void> {
  await database.deleteFrom("veo_ai_drafts").where("id", "=", id).execute();
}
