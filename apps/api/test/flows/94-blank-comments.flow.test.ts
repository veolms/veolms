/**
 * A comment, reply or note needs something to read: spaces and invisible
 * characters alone are refused, when it is written and when it is edited.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const course = await createCourse(flow, { pricing: "free" });
const { client } = await signedUpLearner(flow, "blank");
await enrollForFree(client, course);
const lessonId = course.lessons[0]!.id;

test.after(async () => {
  await flow.close();
});

test("blank comments, replies and notes are refused; short ones and emoji are kept", async () => {
  const threads = `/v1/courses/${course.id}/lessons/${lessonId}/threads`;
  const base = { courseId: course.id, lessonId };
  const comment = await client.post<{ id: string }>(threads, {
    ...base,
    content: "\u{1F44D}",
  });
  assert.equal(comment.status, 201, JSON.stringify(comment.body));
  const thread = `/v1/threads/${comment.body.data!.id}`;
  const code = "    indented code";
  const reply = await client.post<{ id: string; content: string }>(
    `${thread}/replies`,
    { content: code },
  );
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  assert.equal(reply.body.data!.content, code, "kept as written");
  const note = await client.post<{ id: string }>("/v1/notes", {
    ...base,
    content: "k",
  });
  assert.equal(note.status, 201, JSON.stringify(note.body));

  for (const content of ["", "   \n\t ", "\u200B\u200D\uFEFF"]) {
    const refused = await Promise.all([
      client.post(threads, { ...base, content }),
      client.patch(thread, { content }),
      client.post(`${thread}/replies`, { content }),
      client.patch(`/v1/replies/${reply.body.data!.id}`, { content }),
      client.post("/v1/notes", { ...base, content }),
      client.patch(`/v1/notes/${note.body.data!.id}`, { content }),
    ]);
    assert.deepEqual(
      refused.map((answer) => answer.status),
      [400, 400, 400, 400, 400, 400],
      JSON.stringify(content),
    );
  }
});
