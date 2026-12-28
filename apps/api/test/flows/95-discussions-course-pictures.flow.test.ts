/**
 * The Discussions page's courses carry an address for their picture, also
 * when the course has only an uploaded thumbnail and no stored address:
 * the page does not then depend on the website's own media setting.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { signedInAdmin, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

async function uploadThumbnail(): Promise<string> {
  const presigned = await admin.post<{
    uploadUrl: string;
    mediaAssetId: string;
  }>("/v1/media/presign", {
    filename: "thumbnail.png",
    contentType: "image/png",
    fileSize: 1000,
    type: "image",
    visibility: "public",
  });
  assert.equal(presigned.status, 200);
  const { uploadUrl, mediaAssetId } = presigned.body.data!;
  flow.storage.upload(uploadUrl);
  const confirmed = await admin.post(
    `/v1/media/${mediaAssetId}/upload-complete`,
  );
  assert.equal(confirmed.status, 200);
  return mediaAssetId;
}

await test("a course with only an uploaded thumbnail is listed with its 160px copy", async () => {
  const course = await createCourse(flow, {
    title: "Picture From Upload",
    pricing: "free",
  });
  const thumbnailMediaId = await uploadThumbnail();
  await flow.database
    .updateTable("courses")
    .set({ thumbnail_media_id: thumbnailMediaId, thumbnail_url: null })
    .where("id", "=", course.id)
    .execute();

  const response = await admin.get<{
    courses: { id: string; thumbnailUrl?: string | null }[];
  }>("/v1/discussions/workspace");
  assert.equal(response.status, 200);
  const listed = response.body.data!.courses.find(({ id }) => id === course.id);
  assert.equal(
    listed?.thumbnailUrl,
    `https://cdn.flow.test/public/thumbnails/${thumbnailMediaId}/160.webp`,
  );
});

await flow.close();
