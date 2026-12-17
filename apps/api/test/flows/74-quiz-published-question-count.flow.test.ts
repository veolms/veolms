/**
 * Staff see how many questions the published quiz has (owner follow-up,
 * 17 Dec 2026). Emptying the unpublished draft must not make a quiz that
 * learners can still take look like it has no questions.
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

const question = (prompt: string) => ({
  questionType: "single_choice",
  prompt,
  points: 1,
  options: [
    { text: "yes", isCorrect: true },
    { text: "no", isCorrect: false },
  ],
});

await test("a published quiz keeps its question count when its draft is emptied", async () => {
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: "Count quiz",
    questions: [question("One?"), question("Two?")],
  });
  assert.equal(created.status, 201, failure(created));
  const quizId = created.body.data!.id;
  assert.equal(
    created.body.data!.versions[0]?.questionCount,
    null,
    "nothing is published yet",
  );

  const published = await admin.post<Quiz>(`/v1/quizzes/${quizId}/publish`, {});
  assert.equal(published.status, 200, failure(published));
  assert.deepEqual(
    published.body.data!.versions.map((v) => v.questionCount),
    [2],
  );

  // A change starts a draft; then every question is removed from it.
  const added = await admin.post<Quiz>(
    `/v1/quizzes/${quizId}/questions`,
    question("Three?"),
  );
  assert.equal(added.status, 200, failure(added));
  const draft = (await admin.get<Quiz>(`/v1/quizzes/${quizId}`)).body.data!;
  assert.equal(draft.editableVersion?.publishedAt, null, "a draft is open");
  for (const { id } of draft.editableVersion!.questions) {
    const removed = await admin.delete(`/v1/quizzes/${quizId}/questions/${id}`);
    assert.equal(removed.status, 200, failure(removed));
  }

  const after = (await admin.get<Quiz>(`/v1/quizzes/${quizId}`)).body.data!;
  assert.equal(
    after.editableVersion?.questions.length,
    0,
    "the draft is empty",
  );
  assert.equal(
    after.versions.find((v) => v.publishedAt)?.questionCount,
    2,
    "learners still get the two published questions",
  );
});

await flow.close();
