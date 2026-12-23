/**
 * A course's cover art (the picture a phone's media controls show while a
 * lesson plays in the background), through the real API: staff set, replace
 * and remove it; learners and signed-out visitors get its address; only a
 * square, large enough, public JPG, PNG or WebP can be one; and a course
 * deleted for good takes its picture along, unless another course uses it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  Course,
  CourseOverviewResponse,
  PresignMediaResponse,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";
import { createCourseDeletionService } from "../../src/modules/courses/lifecycle/course-deletion.service.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

/** The start of a PNG of this size: all the API reads of one. */
function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "latin1");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

/** A picture uploaded the way the editor does it. */
async function uploadPicture(
  bytes: Buffer,
  options: {
    contentType?: string;
    visibility?: "public" | "private";
    /** Leave it as an upload that has not finished. */
    unfinished?: boolean;
  } = {},
): Promise<string> {
  const contentType = options.contentType ?? "image/png";
  const presigned = await admin.post<PresignMediaResponse>(
    "/v1/media/presign",
    {
      filename: `cover.${contentType.split("/")[1]}`,
      contentType,
      fileSize: bytes.length,
      type: "image",
      ...(options.visibility === "private" ? {} : { visibility: "public" }),
    },
  );
  assert.equal(presigned.status, 200, JSON.stringify(presigned.body));
  const { uploadUrl, mediaAssetId } = presigned.body.data!;
  flow.storage.upload(uploadUrl, bytes);
  if (options.unfinished) return mediaAssetId;
  const confirmed = await admin.post(
    `/v1/media/${mediaAssetId}/upload-complete`,
  );
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  return mediaAssetId;
}

async function editorCourse(course: FlowCourse): Promise<Course> {
  const editor = await admin.get<{ course: Course }>(
    `/v1/courses/${course.id}/editor`,
  );
  assert.equal(editor.status, 200, JSON.stringify(editor.body));
  return editor.body.data!.course;
}

async function saveCoverArt(
  course: FlowCourse,
  coverArtMediaId: string | null,
  client: FlowClient = admin,
) {
  const { version } = await editorCourse(course);
  return client.patch(`/v1/courses/${course.id}/basics`, {
    coverArtMediaId,
    version,
  });
}

/** The address a viewer's course page and lesson page are given. */
async function shownCoverArt(client: FlowClient, course: FlowCourse) {
  const answers = [];
  for (const part of ["overview", "curriculum"]) {
    const answer = await client.get<Pick<CourseOverviewResponse, "course">>(
      `/v1/courses/${course.id}/${part}`,
    );
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    answers.push(answer.body.data!.course.coverArtUrl);
  }
  assert.equal(answers[0], answers[1], "both answers name the same picture");
  return answers[0];
}

await test("staff set, replace and remove it, and viewers get each change", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client: learner } = await signedUpLearner(flow);
  const visitor = flow.visitor();
  assert.equal(await shownCoverArt(learner, course), undefined);

  const first = await uploadPicture(png(1400, 1400));
  const set = await saveCoverArt(course, first);
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const saved = await editorCourse(course);
  assert.equal(saved.coverArtMediaId, first);
  assert.match(
    saved.coverArtUrl ?? "",
    new RegExp(`/public/thumbnails/${first}/1280\\.webp$`, "u"),
  );
  assert.equal(await shownCoverArt(learner, course), saved.coverArtUrl);
  assert.equal(await shownCoverArt(visitor, course), saved.coverArtUrl);

  // A new picture has a new address, so no copy of the old one is shown.
  const second = await uploadPicture(png(2000, 2000));
  const replaced = await saveCoverArt(course, second);
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
  const next = await shownCoverArt(learner, course);
  assert.match(next ?? "", new RegExp(`/${second}/1280\\.webp$`, "u"));

  const removed = await saveCoverArt(course, null);
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal((await editorCourse(course)).coverArtMediaId, null);
  assert.equal(await shownCoverArt(learner, course), undefined);
});

await test("saving a course's other details keeps it", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const picture = await uploadPicture(png(1400, 1400));
  assert.equal((await saveCoverArt(course, picture)).status, 200);

  const { version } = await editorCourse(course);
  const saved = await admin.patch(`/v1/courses/${course.id}/basics`, {
    shortDescription: "Another line",
    version,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const after = await editorCourse(course);
  assert.equal(after.shortDescription, "Another line");
  assert.equal(after.coverArtMediaId, picture);
});

await test("one added by someone other than the course's creator is shown too", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { userId: creatorId } = await signedUpLearner(flow);
  await flow.database
    .updateTable("courses")
    .set({ creator_id: creatorId })
    .where("id", "=", course.id)
    .execute();

  const picture = await uploadPicture(png(1400, 1400));
  assert.equal((await saveCoverArt(course, picture)).status, 200);

  const { client: learner } = await signedUpLearner(flow);
  for (const viewer of [learner, flow.visitor()]) {
    assert.match(
      (await shownCoverArt(viewer, course)) ?? "",
      new RegExp(`/${picture}/1280\\.webp$`, "u"),
    );
  }
});

await test("a picture the phone could not show well is refused", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const kept = await uploadPicture(png(1400, 1400));
  assert.equal((await saveCoverArt(course, kept)).status, 200);

  const gif = Buffer.alloc(64);
  gif.write("GIF89a", 0, "latin1");
  const refused: [string, string][] = [
    ["one pixel too small", await uploadPicture(png(1399, 1399))],
    ["not square", await uploadPicture(png(1920, 1400))],
    ["a GIF", await uploadPicture(gif, { contentType: "image/gif" })],
    [
      "not public",
      await uploadPicture(png(1400, 1400), { visibility: "private" }),
    ],
    [
      "still uploading",
      await uploadPicture(png(1400, 1400), { unfinished: true }),
    ],
    ["no such picture", crypto.randomUUID()],
  ];
  for (const [why, mediaId] of refused) {
    const answer = await saveCoverArt(course, mediaId);
    assert.equal(answer.status, 400, `${why}: ${JSON.stringify(answer.body)}`);
    assert.equal(answer.body.error?.code, "INVALID_COVER_ART", why);
  }
  assert.equal((await editorCourse(course)).coverArtMediaId, kept);
});

await test("deleting a course for good takes its picture, not one another course uses", async () => {
  const [deleted, kept] = await Promise.all([
    createCourse(flow, { pricing: "free" }),
    createCourse(flow, { pricing: "free" }),
  ]);
  const own = await uploadPicture(png(1400, 1400));
  const shared = await uploadPicture(png(1400, 1400));
  const fileOf = async (id: string) =>
    (
      await flow.database
        .selectFrom("media_assets")
        .select("storage_key")
        .where("id", "=", id)
        .executeTakeFirst()
    )?.storage_key;

  /** Deletes it, and runs the clean-up as if its 30 days were over. */
  const deleteForGood = async (course: FlowCourse) => {
    const answer = await admin.delete(`/v1/courses/${course.id}`);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    await flow.database
      .updateTable("course_deletion_jobs")
      .set({ scheduled_for: new Date(Date.now() - 1_000) })
      .where("course_id", "=", course.id)
      .execute();
    const { failed, storage } = await createCourseDeletionService({
      database: flow.database,
      storage: flow.services.storage,
    }).purgeDueCourses();
    assert.deepEqual([failed, storage.failed], [0, 0]);
  };

  assert.equal((await saveCoverArt(kept, shared)).status, 200);
  assert.equal((await saveCoverArt(deleted, shared)).status, 200);
  await deleteForGood(deleted);
  assert.ok(flow.storage.has((await fileOf(shared))!), "still in storage");
  assert.equal((await editorCourse(kept)).coverArtMediaId, shared);

  assert.equal((await saveCoverArt(kept, own)).status, 200);
  const file = (await fileOf(own))!;
  assert.ok(flow.storage.has(file));
  await deleteForGood(kept);
  assert.equal(await fileOf(own), undefined);
  assert.equal(flow.storage.has(file), false);
});

await test("a learner cannot change it", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const picture = await uploadPicture(png(1400, 1400));
  assert.equal((await saveCoverArt(course, picture)).status, 200);

  const { client: learner } = await signedUpLearner(flow);
  assert.equal((await saveCoverArt(course, null, learner)).status, 403);
  assert.equal((await editorCourse(course)).coverArtMediaId, picture);
});

await flow.close();
