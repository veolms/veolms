/**
 * Publishing and hiding a quiz take turns (owner follow-up, 17 Dec 2026).
 * Publish used to read the draft first and write later, with nothing
 * stopping a colleague's change in between, so a publish could freeze
 * questions that had just been removed, or put a quiz back on show right
 * after a colleague hid it. Both now work one at a time per quiz.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Quiz } from "@veolms/contracts";

import { signedInAdmin, startFlowApp } from "./setup/flow-app.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

function failure(response: { status: number; body: unknown }) {
  return `answered ${response.status}: ${JSON.stringify(response.body)}`;
}

const question = {
  questionType: "single_choice",
  prompt: "2 + 2 = ?",
  points: 1,
  options: [
    { text: "4", isCorrect: true },
    { text: "5", isCorrect: false },
  ],
};

await test("a publish waits for a colleague's change to the quiz and then checks what is left", async () => {
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: "Taking turns",
    questions: [question],
  });
  assert.equal(created.status, 201, failure(created));
  const quizId = created.body.data!.id;
  const draftId = created.body.data!.editableVersion!.id;

  let publish: ReturnType<typeof admin.post<Quiz>> | undefined;
  // A colleague's change holds the quiz; the publish is asked for meanwhile.
  await flow.database.transaction().execute(async (trx) => {
    await trx
      .selectFrom("quizzes")
      .select("id")
      .where("id", "=", quizId)
      .forUpdate()
      .execute();
    publish = admin.post<Quiz>(`/v1/quizzes/${quizId}/publish`, {});
    await new Promise((resolve) => setTimeout(resolve, 800));
    // Their change: the draft's only question is removed.
    await trx
      .updateTable("quiz_questions")
      .set({ deleted_at: new Date() })
      .where("quiz_version_id", "=", draftId)
      .execute();
  });
  const result = await publish!;
  assert.equal(result.status, 400, failure(result));
  const stored = await flow.database
    .selectFrom("quiz_versions")
    .select("published_at")
    .where("id", "=", draftId)
    .executeTakeFirstOrThrow();
  assert.equal(stored.published_at, null, "an empty draft was not frozen");
});

await flow.close();
