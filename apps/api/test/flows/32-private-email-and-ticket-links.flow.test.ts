import assert from "node:assert/strict";
import { test } from "node:test";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

/**
 * Security audit, 27 Nov 2026:
 * - discussion search matched an author's private email, so a classmate
 *   could recover it piece by piece;
 * - a support ticket's page link accepted any address, shown to staff as a
 *   link to open.
 */
const flow = await startFlowApp();

await test("discussion search finds a post by its author's name, never by their email", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const author = await signedUpLearner(flow, "author");
  const classmate = await signedUpLearner(flow, "classmate");
  await enrollForFree(author.client, course);
  await enrollForFree(classmate.client, course);
  // An address that shares nothing with the author's name or username.
  const secret = `zqxprivate${Date.now()}`;
  await flow.database
    .updateTable("users")
    .set({ email: `${secret}@flow.test` })
    .where("id", "=", author.userId)
    .execute();

  const posted = await author.client.post(
    `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/threads`,
    {
      courseId: course.id,
      lessonId: course.lessons[0]!.id,
      content: "a harmless question about closures",
    },
  );
  assert.equal(posted.status, 201, JSON.stringify(posted.body.error));
  const reply = await author.client.post(
    `/v1/threads/${(posted.body.data as { id: string }).id}/replies`,
    { content: "and a follow-up of my own" },
  );
  assert.ok(reply.status < 300, JSON.stringify(reply.body.error));

  const hits = async (term: string) => {
    const found = await classmate.client.get(
      `/v1/threads?search=${encodeURIComponent(term)}`,
    );
    assert.equal(found.status, 200);
    return (JSON.stringify(found.body).match(/harmless question/g) ?? [])
      .length;
  };
  assert.ok((await hits("closures")) > 0, "found by its text");
  assert.ok((await hits(author.learner.username)) > 0, "found by username");
  assert.equal(await hits(`${secret}@flow.test`), 0, "not by the full email");
  assert.equal(await hits(secret), 0, "not by a part of the email");
  assert.equal(await hits(secret.slice(0, 6)), 0, "not by its first letters");
});

await test("a ticket's page link is a page of this site or nothing", async () => {
  const { client } = await signedUpLearner(flow, "reporter");
  const base = { kind: "problem", category: "video", content: "please look" };
  for (const pagePath of [
    "https://evil.example/login",
    "//evil.example/login",
    "javascript:alert(document.domain)",
  ]) {
    const refused = await client.post("/v1/support/tickets", {
      ...base,
      pagePath,
      pageLabel: "My course page",
    });
    assert.equal(refused.status, 400, pagePath);
  }
  const kept = await client.post<{ id: string }>("/v1/support/tickets", {
    ...base,
    pagePath: "/learn/some-course/lecture-3?thread=1",
    pageLabel: "Lecture 3",
  });
  assert.equal(kept.status, 201, JSON.stringify(kept.body.error));
});

await flow.close();
