/**
 * The Discussions Q&A filter through the real API: "Answered"
 * (`team_answered`) is a question someone on the team replied to, or a
 * solved one; "Unanswered" (`unanswered`) is the rest, including one only
 * learners replied to. Together they are every question.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const course = await createCourse(flow, {
  title: "Team Answered Course",
  pricing: "free",
});
const lessonId = course.lessons[0]!.id;
const asker = await signedUpLearner(flow, "asker");
const other = await signedUpLearner(flow, "other");
await enrollForFree(asker.client, course);
await enrollForFree(other.client, course);

function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

async function ask(text: string) {
  return ok<{ id: string }>(
    await asker.client.post(
      `/v1/courses/${course.id}/lessons/${lessonId}/threads`,
      {
        courseId: course.id,
        lessonId,
        kind: "question",
        content: text,
        visibility: "public",
      },
    ),
    201,
  ).id;
}

const untouched = await ask("Nobody replied to this one");
const learnerOnly = await ask("Only a learner replied to this one");
ok(
  await other.client.post(`/v1/threads/${learnerOnly}/replies`, {
    content: "Same problem here",
  }),
  201,
);
const teamReplied = await ask("The team replied to this one");
ok(
  await admin.post(`/v1/threads/${teamReplied}/replies`, {
    content: "Here is how to fix it",
  }),
  201,
);

interface WorkspacePage {
  items: { id: string }[];
  total?: number;
}

async function ids(status: string) {
  const page = ok<WorkspacePage>(
    await admin.get<WorkspacePage>(
      `/v1/discussions/workspace?tab=q-and-a&courseId=${course.id}&status=${status}&page=1&limit=50`,
    ),
  );
  return { ids: page.items.map((item) => item.id).sort(), total: page.total };
}

await test("Answered is a question the team replied to", async () => {
  const answered = await ids("team_answered");
  assert.deepEqual(answered.ids, [teamReplied]);
  assert.equal(answered.total, 1);
});

await test("Unanswered includes one only learners replied to", async () => {
  const unanswered = await ids("unanswered");
  assert.deepEqual(unanswered.ids, [untouched, learnerOnly].sort());
  assert.equal(unanswered.total, 2);
});

await test("Answered and Unanswered together are every question", async () => {
  const all = await ids("all");
  const answered = await ids("team_answered");
  const unanswered = await ids("unanswered");
  assert.deepEqual([...answered.ids, ...unanswered.ids].sort(), all.ids);
});

await flow.close();
