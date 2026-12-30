/**
 * Files added while editing a comment or a reply, through the real API: they
 * join it beside those it already has, and a file that cannot be added is
 * refused with the whole edit instead of being left out without a word.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const course = await createCourse(flow, { pricing: "free" });
const ana = await signedUpLearner(flow, "editfilesa");
const ben = await signedUpLearner(flow, "editfilesb");
await enrollForFree(ana.client, course);
await enrollForFree(ben.client, course);
const lessonId = course.lessons[0]!.id;

test.after(async () => {
  await flow.close();
});

interface Thread {
  id: string;
  content: string;
  attachments: Array<{ id: string; fileName: string }>;
}

/** A learner's uploaded file, not in any post yet. */
async function uploadedFile(ownerId: string, fileName: string) {
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("learning_attachments")
    .values({
      id,
      owner_id: ownerId,
      target_type: null,
      target_id: null,
      kind: "document",
      storage_key: `discussion-uploads/${id}`,
      file_name: fileName,
      file_url: `https://files.example.com/${id}`,
      mime_type: "text/plain",
      file_size: 8,
      status: "ready",
      metadata: null,
    })
    .execute();
  return id;
}

async function postComment(client: FlowClient, attachmentIds: string[]) {
  const posted = await client.post<Thread>(
    `/v1/courses/${course.id}/lessons/${lessonId}/threads`,
    { courseId: course.id, lessonId, content: "My plan", attachmentIds },
  );
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  return posted.body.data!;
}

const namesOf = (thread: Thread) =>
  thread.attachments.map((file) => file.fileName).sort();

test("a file added in an edit joins those the comment already has", async () => {
  const first = await uploadedFile(ana.userId, "first.txt");
  const comment = await postComment(ana.client, [first]);
  const second = await uploadedFile(ana.userId, "second.txt");
  const edit = { content: "My plan, corrected", attachmentIds: [second] };

  // Sent twice, as a request whose answer was lost is.
  for (let sent = 0; sent < 2; sent += 1) {
    const edited = await ana.client.patch<Thread>(
      `/v1/threads/${comment.id}`,
      edit,
    );
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.deepEqual(namesOf(edited.body.data!), ["first.txt", "second.txt"]);
  }

  const shown = await ana.client.get<Thread>(`/v1/threads/${comment.id}`);
  assert.deepEqual(namesOf(shown.body.data!), ["first.txt", "second.txt"]);

  // An edit of the words alone leaves the files.
  const words = await ana.client.patch<Thread>(`/v1/threads/${comment.id}`, {
    content: "My plan, again",
  });
  assert.deepEqual(namesOf(words.body.data!), ["first.txt", "second.txt"]);
});

test("someone else's file, or one in another comment, refuses the whole edit", async () => {
  const comment = await postComment(ana.client, []);
  const bens = await uploadedFile(ben.userId, "bens.txt");
  const used = await uploadedFile(ana.userId, "used.txt");
  await postComment(ana.client, [used]);

  for (const id of [bens, used]) {
    const refused = await ana.client.patch(`/v1/threads/${comment.id}`, {
      content: "Not saved",
      attachmentIds: [id],
    });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
  }
  const shown = await ana.client.get<Thread>(`/v1/threads/${comment.id}`);
  assert.equal(shown.body.data!.content, "My plan");
  assert.deepEqual(shown.body.data!.attachments, []);
});

test("a file added in a reply's edit joins it, and one that cannot be added refuses the edit", async () => {
  const comment = await postComment(ana.client, []);
  const first = await uploadedFile(ana.userId, "first.txt");
  const posted = await ana.client.post<Thread>(
    `/v1/threads/${comment.id}/replies`,
    { content: "My answer", attachmentIds: [first] },
  );
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  const reply = `/v1/replies/${posted.body.data!.id}`;
  const second = await uploadedFile(ana.userId, "second.txt");

  // Sent twice, as a request whose answer was lost is.
  for (let sent = 0; sent < 2; sent += 1) {
    const edited = await ana.client.patch<Thread>(reply, {
      content: "My answer, corrected",
      attachmentIds: [second],
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.deepEqual(namesOf(edited.body.data!), ["first.txt", "second.txt"]);
  }

  const bens = await uploadedFile(ben.userId, "bens.txt");
  const refused = await ana.client.patch(reply, {
    content: "Not saved",
    attachmentIds: [bens],
  });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));

  const shown = await ana.client.get<{ replies: Thread[] }>(
    `/v1/threads/${comment.id}/replies`,
  );
  const [saved] = shown.body.data!.replies;
  assert.equal(saved!.content, "My answer, corrected");
  assert.deepEqual(namesOf(saved!), ["first.txt", "second.txt"]);
});
