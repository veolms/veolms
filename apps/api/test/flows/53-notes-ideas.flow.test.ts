/**
 * Ideas and timelines in a lesson's notes through the real API: a timeline
 * picture must be a stored picture, a learner who may open the lesson gets
 * the published note as written, and gets the link to a timeline picture the
 * note shows but not to another one.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  LearnerLessonNote,
  LessonMediaLinkResponse,
  LessonNoteDraftResponse,
} from "@veolms/contracts";

import { signedInAdmin, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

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

function failsWith(
  response: { status: number; body: { error?: { code?: string } } },
  status: number,
  code: string,
) {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  assert.equal(response.body.error?.code, code);
}

const text = (value: string) => ({ type: "text", text: value });

function para(value: string) {
  return { type: "paragraph", content: [text(value)] };
}

function doc(...blocks: unknown[]) {
  return { schemaVersion: 1, blocks };
}

function timeline(firstPicture: unknown) {
  return {
    type: "timeline",
    events: [
      {
        when: "2009",
        icon: "start",
        picture: firstPicture,
        content: [text("Node.js is born")],
      },
      { when: "2010", icon: "package", content: [text("npm arrives")] },
    ],
  };
}

/** A picture in someone's media library, as an upload leaves it. */
async function imageAsset(ownerId: string = FLOW_ADMIN.id) {
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("media_assets")
    .values({
      id,
      owner_id: ownerId,
      type: "image",
      storage_provider: "s3",
      storage_key: `protected/thumbnails/${id}/original.png`,
      original_filename: `picture-${id.slice(0, 8)}.png`,
      mime_type: "image/png",
      size_bytes: 2048,
      width: null,
      height: null,
      duration_seconds: null,
      metadata: JSON.stringify({}),
      status: "ready",
      upload_id: null,
      upload_part_size: null,
    })
    .execute();
  return id;
}

await test("a timeline picture is kept, published and given to a learner", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const notes = `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/notes`;
  const save = (document: unknown) =>
    admin.request<LessonNoteDraftResponse>("PUT", `${notes}/draft`, {
      doc: document,
    });

  // A picture that is not stored is refused.
  failsWith(
    await save(doc(timeline({ mediaId: crypto.randomUUID(), alt: "Missing" }))),
    400,
    "INVALID_MEDIA",
  );

  const shown = await imageAsset();
  const notShown = await imageAsset();
  const note = doc(
    { type: "quote", content: [text("Start small.")] },
    {
      type: "idea",
      id: "what-is-a-server",
      question: [text("What is a server?")],
      children: [para("A computer that answers.")],
      deeper: [para("It listens on a port.")],
    },
    timeline({ mediaId: shown, alt: "Node.js logo" }),
  );
  ok(await save(note));
  ok(await admin.post<LessonNoteDraftResponse>(`${notes}/publish`, {}));

  // A learner who may open the lesson gets the note as written.
  const visitor = flow.visitor();
  const read = ok(await visitor.get<LearnerLessonNote>(notes));
  assert.deepEqual(read.doc, note);

  // The picture the timeline shows is given; another stored one is not.
  const link = ok(
    await visitor.get<LessonMediaLinkResponse>(`${notes}/media/${shown}`),
  );
  assert.ok(link.url.includes(shown), "the address names the file");
  failsWith(
    await visitor.get(`${notes}/media/${notShown}`),
    404,
    "NOTE_MEDIA_NOT_FOUND",
  );
});

await flow.close();
