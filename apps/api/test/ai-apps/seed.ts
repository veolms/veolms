/** What the sample academy and the benchmark both put in the database. */
import assert from "node:assert/strict";
import crypto from "node:crypto";

import type { FlowApp, FlowClient } from "../flows/setup/flow-app.ts";
import { asVtt, type Lecture } from "./lectures.ts";

/** Gives a lesson's video its words, as the subtitles of a real lesson. */
export async function addTranscript(
  flow: FlowApp,
  { id: lessonId, mediaId }: { id: string; mediaId: string | null },
  lecture: Lecture,
) {
  assert.ok(mediaId);
  const key = `subtitles/${mediaId}.vtt`;
  await flow.database
    .updateTable("media_assets")
    .set({ duration_seconds: Math.ceil(lecture.seconds) })
    .where("id", "=", mediaId)
    .execute();
  await flow.database
    .insertInto("lesson_subtitles")
    .values({
      id: crypto.randomUUID(),
      lesson_id: lessonId,
      media_asset_id: mediaId,
      language: "en",
      label: "English",
      storage_key: key,
      kind: "captions",
      source: "youtube",
      created_at: new Date(),
      updated_at: new Date(),
    })
    .execute();
  flow.storage.put(key, Buffer.from(asVtt(lecture)), "text/vtt");
}

export interface Confusing {
  concept: string;
  confuses: string;
  comments: number;
  wrongShare: number | null;
}

/** What confuses learners, as the academy's own AI summed it up. */
export async function addConfusion(
  flow: FlowApp,
  at: { courseId: string; lessonId: string },
  concepts: readonly Confusing[],
) {
  await flow.database
    .insertInto("lesson_confusion_summaries")
    .values({
      lesson_id: at.lessonId,
      course_id: at.courseId,
      summary: JSON.stringify({ concepts }),
      comment_count: concepts.reduce((sum, one) => sum + one.comments, 0),
      answer_count: 20,
      input_hash: "sample",
      model: null,
      built_by: null,
    })
    .execute();
}

/** An admin lets AI apps read those summaries. */
export async function shareSummaries(flow: FlowApp, owner: FlowClient) {
  // The route makes the settings' row; the switches need a person's click.
  const made = await owner.patch("/v1/platform/ai-settings", {
    monthlyBudgetUsd: 20,
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  await flow.database
    .updateTable("ai_settings")
    .set({
      enabled: true,
      use_learner_comments: true,
      share_confusion_summaries: true,
    })
    .execute();
}
