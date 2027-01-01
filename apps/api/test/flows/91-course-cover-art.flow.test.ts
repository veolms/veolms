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

/** Where the file is kept; undefined once the picture is deleted. */
async function fileOf(mediaId: string): Promise<string | undefined> {
  const row = await flow.database
    .selectFrom("media_assets")
    .select("storage_key")
    .where("id", "=", mediaId)
    .executeTakeFirst();
  return row?.storage_key;
}

/** Deletes it, and runs the clean-up as if its 30 days were over. */
async function deleteForGood(course: FlowCourse) {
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

  // The media address gives it to visitors too, while a course shows it.
  const media = `/v1/media/${first}`;
  assert.equal((await visitor.get(media)).status, 200);

  // A new picture has a new address, so no copy of the old one is shown.
  const second = await uploadPicture(png(2000, 2000));
  const replaced = await saveCoverArt(course, second);
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
  const next = await shownCoverArt(learner, course);
  assert.match(next ?? "", new RegExp(`/${second}/1280\\.webp$`, "u"));

  assert.equal((await visitor.get(media)).status, 404);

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

await test("a picture another course shows by its address, or another file's size, is kept", async () => {
  const [deleted, byAddress] = await Promise.all([
    createCourse(flow, { pricing: "free" }),
    createCourse(flow, { pricing: "free" }),
  ]);
  const shown = await uploadPicture(png(1400, 1400));
  const copy = (await fileOf(shown))!.replace(/[^/]+$/u, "1280.webp");
  flow.storage.put(copy, Buffer.from("size"), "image/webp");
  const saved = await admin.patch(`/v1/courses/${byAddress.id}/thumbnail`, {
    thumbnailUrl: `https://cdn.flow.test/${copy}`,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((await saveCoverArt(deleted, shown)).status, 200);
  await deleteForGood(deleted);
  assert.ok(flow.storage.has(copy), "shown by its address");

  // Another picture whose saved sizes are in this one's folder.
  const [course, borrower] = [
    await createCourse(flow, { pricing: "free" }),
    await uploadPicture(png(1400, 1400)),
  ];
  const lender = await uploadPicture(png(1400, 1400));
  const size = (await fileOf(lender))!.replace(/[^/]+$/u, "1280.webp");
  flow.storage.put(size, Buffer.from("size"), "image/webp");
  await flow.database
    .updateTable("media_assets")
    .set({ metadata: JSON.stringify({ variants: [{ key: size }] }) })
    .where("id", "=", borrower)
    .execute();
  assert.equal((await saveCoverArt(course, lender)).status, 200);
  await deleteForGood(course);
  assert.ok(flow.storage.has(size), "another picture's size");
});

/** Reports a transfer with this file as its proof; reads the proof back. */
async function sentAsProof(client: FlowClient, mediaId: string) {
  const course = await createCourse(flow, { price: 900 });
  const ordered = await client.post("/v1/checkout/orders", {
    items: [{ itemType: "course", courseId: course.id }],
  });
  assert.ok(ordered.status < 300, JSON.stringify(ordered.body));
  const { order_id: orderId } = await flow.database
    .selectFrom("order_items")
    .select("order_id")
    .where("course_id", "=", course.id)
    .executeTakeFirstOrThrow();
  const reported = await client.post<{ id: string }>(
    `/v1/orders/${orderId}/manual-payment`,
    {
      paymentMethod: "bank_transfer",
      transactionReference: `COVERART${mediaId.slice(0, 8)}`,
      proofMediaId: mediaId,
    },
  );
  assert.ok(reported.status < 300, JSON.stringify(reported.body));
  const row = flow.database
    .selectFrom("manual_payment_requests")
    .select("proof_media_id")
    .where("id", "=", reported.body.data!.id);
  return async () => (await row.executeTakeFirstOrThrow()).proof_media_id;
}

await test("deleting a course for good leaves a picture a bundle, a workshop or a payment uses", async () => {
  const uses: Record<
    string,
    (mediaId: string) => Promise<() => Promise<string | null>>
  > = {
    async bundle(mediaId) {
      const inside = await createCourse(flow);
      const made = await admin.post<{ id: string }>("/v1/bundles", {
        slug: `cover-${mediaId}`,
        title: "Bundle",
        price: 900,
        thumbnailMediaId: mediaId,
        courseIds: [inside.id],
      });
      assert.ok(made.status < 300, JSON.stringify(made.body));
      const row = flow.database
        .selectFrom("course_bundles")
        .select("thumbnail_media_id")
        .where("id", "=", made.body.data!.id);
      return async () =>
        (await row.executeTakeFirstOrThrow()).thumbnail_media_id;
    },
    async workshop(mediaId) {
      const made = await admin.post<{ id: string }>("/v1/workshops/admin", {
        title: "Workshop",
        coverMediaId: mediaId,
      });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      const row = flow.database
        .selectFrom("workshops")
        .select("cover_media_id")
        .where("id", "=", made.body.data!.id);
      return async () => (await row.executeTakeFirstOrThrow()).cover_media_id;
    },
    async "workshop by address"(mediaId) {
      const made = await admin.post<{ id: string }>("/v1/workshops/admin", {
        title: "Workshop",
        coverUrl: `https://cdn.flow.test/${await fileOf(mediaId)}`,
      });
      assert.equal(made.status, 201, JSON.stringify(made.body));
      return async () => ((await fileOf(mediaId)) ? mediaId : null);
    },
    payment: async (mediaId) => sentAsProof(admin, mediaId),
  };

  const lost: string[] = [];
  for (const [name, use] of Object.entries(uses)) {
    const course = await createCourse(flow, { pricing: "free" });
    const picture = await uploadPicture(png(1400, 1400));
    const usedPicture = await use(picture);
    assert.equal(await usedPicture(), picture, name);
    assert.equal((await saveCoverArt(course, picture)).status, 200);
    await deleteForGood(course);
    const file = await fileOf(picture);
    if ((await usedPicture()) !== picture || !file || !flow.storage.has(file)) {
      lost.push(name);
    }
  }
  assert.deepEqual(lost, []);
});

await test("a deleted course's picture is not kept by someone else's payment, or a deleted bundle or workshop", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const picture = await uploadPicture(png(1400, 1400));
  assert.equal((await saveCoverArt(course, picture)).status, 200);
  const { client: learner } = await signedUpLearner(flow);
  await sentAsProof(learner, picture);
  const inside = await createCourse(flow);
  const bundle = await admin.post<{ id: string }>("/v1/bundles", {
    slug: `deleted-${picture}`,
    title: "Bundle",
    price: 900,
    thumbnailMediaId: picture,
    courseIds: [inside.id],
  });
  assert.ok(bundle.status < 300, JSON.stringify(bundle.body));
  const workshop = await admin.post<{ id: string }>("/v1/workshops/admin", {
    title: "Workshop",
    coverMediaId: picture,
  });
  assert.equal(workshop.status, 201, JSON.stringify(workshop.body));
  for (const path of [
    `/v1/bundles/${bundle.body.data!.id}`,
    `/v1/workshops/admin/${workshop.body.data!.id}`,
  ]) {
    const deleted = await admin.delete(path);
    assert.ok(deleted.status < 300, JSON.stringify(deleted.body));
  }

  const file = (await fileOf(picture))!;
  await deleteForGood(course);
  assert.equal(await fileOf(picture), undefined);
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
