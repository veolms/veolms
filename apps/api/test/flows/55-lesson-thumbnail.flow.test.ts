/**
 * A lesson's own picture, through the real API: staff set, replace and
 * remove it on the lesson; only an image can be one; changing it takes the
 * lesson thumbnail permission; saving other details keeps it; and
 * learners' course overview carries it.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { grantPlatformRole } from "@veolms/database";

import type { FlowClient } from "./setup/flow-app.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

/** A file in someone's library, as an upload leaves it. */
async function mediaAsset(options: {
  type: "image" | "video";
  mimeType: string;
  ownerId?: string;
}) {
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("media_assets")
    .values({
      id,
      owner_id: options.ownerId ?? FLOW_ADMIN.id,
      type: options.type,
      storage_provider: "s3",
      storage_key: `public/thumbnails/${id}/original.png`,
      original_filename: `picture-${id.slice(0, 8)}.png`,
      mime_type: options.mimeType,
      size_bytes: 2048,
      width: 1280,
      height: 720,
      duration_seconds: null,
      metadata: JSON.stringify({}),
      status: "ready",
      upload_id: null,
      upload_part_size: null,
    })
    .execute();
  return id;
}

const picture = (ownerId?: string) =>
  mediaAsset({ type: "image", mimeType: "image/png", ownerId });

const lessonPath = (course: FlowCourse, index = 0) =>
  `/v1/courses/${course.id}/lessons/${course.lessons[index]!.id}`;

async function editorThumbnail(course: FlowCourse, index = 0) {
  const editor = await admin.get<{
    sections: {
      lessons?: { id: string; thumbnailMediaId?: string | null }[];
    }[];
  }>(`/v1/courses/${course.id}/editor`);
  assert.equal(editor.status, 200, JSON.stringify(editor.body));
  const lessons = editor.body.data!.sections.flatMap((s) => s.lessons ?? []);
  return lessons.find((lesson) => lesson.id === course.lessons[index]!.id)
    ?.thumbnailMediaId;
}

async function storedThumbnail(course: FlowCourse, index = 0) {
  const row = await flow.database
    .selectFrom("course_lessons")
    .select("thumbnail_media_id")
    .where("id", "=", course.lessons[index]!.id)
    .executeTakeFirstOrThrow();
  return row.thumbnail_media_id;
}

/** Someone whose only academy role holds exactly these permissions. */
async function teamMemberWith(permissionKeys: string[], label: string) {
  const account = await signedUpLearner(flow, label);
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `${label}_${Date.now()}` })
    .execute();
  for (const key of permissionKeys) {
    const permission = await flow.database
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", key)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("role_permissions")
      .values({
        role_id: roleId,
        permission_id: permission.id,
        effect: "allow",
      })
      .execute();
  }
  await grantPlatformRole(flow.database, { userId: account.userId, roleId });
  clearAllCaches();
  const client: FlowClient = flow.visitor();
  const answer = await client.signIn(account.learner.email);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return { ...account, client };
}

await test("staff set, replace and remove a lesson's picture", async () => {
  const course = await createCourse(flow, { lessons: [{}, {}] });
  assert.equal(await editorThumbnail(course), null);

  const first = await picture();
  const set = await admin.patch(lessonPath(course), {
    thumbnailMediaId: first,
  });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(await editorThumbnail(course), first);
  // The other lesson keeps none.
  assert.equal(await editorThumbnail(course, 1), null);

  const second = await picture();
  const replaced = await admin.patch(lessonPath(course), {
    thumbnailMediaId: second,
  });
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body));
  assert.equal(await editorThumbnail(course), second);

  const removed = await admin.patch(lessonPath(course), {
    thumbnailMediaId: null,
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(await editorThumbnail(course), null);

  // Removing a picture that is not there changes nothing.
  const again = await admin.patch(lessonPath(course), {
    thumbnailMediaId: null,
  });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(await storedThumbnail(course), null);
});

await test("saving a lesson's other details keeps its picture", async () => {
  const course = await createCourse(flow, { lessons: [{}] });
  const id = await picture();
  await admin.patch(lessonPath(course), { thumbnailMediaId: id });

  const renamed = await admin.patch(lessonPath(course), {
    title: "Renamed lesson",
    isPreview: true,
  });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(await storedThumbnail(course), id);
});

await test("only an existing image can be a lesson's picture", async () => {
  const course = await createCourse(flow, { lessons: [{}] });
  const video = course.lessons[0]!.mediaId!;
  const svg = await mediaAsset({ type: "image", mimeType: "image/svg+xml" });
  for (const refused of [video, svg, crypto.randomUUID()]) {
    const answer = await admin.patch(lessonPath(course), {
      thumbnailMediaId: refused,
    });
    assert.equal(answer.status, 400, JSON.stringify(answer.body));
    assert.equal(
      (answer.body as { error?: { code?: string } }).error?.code,
      "INVALID_THUMBNAIL",
    );
  }
  assert.equal(await storedThumbnail(course), null);
});

await test("changing a lesson's picture takes the lesson thumbnail permission", async () => {
  const detailsOnly = await teamMemberWith(
    ["lesson.read", "lesson.details.update"],
    "thumbdetails",
  );
  const thumbnails = await teamMemberWith(
    ["lesson.read", "lesson.thumbnail.update"],
    "thumbeditor",
  );
  const course = await createCourse(flow, { lessons: [{}] });
  // Their own course, as an instructor's would be.
  for (const member of [detailsOnly, thumbnails]) {
    await flow.database
      .updateTable("courses")
      .set({ creator_id: member.userId })
      .where("id", "=", course.id)
      .execute();
    clearAllCaches();
    const id = await picture(member.userId);
    const answer = await member.client.patch(lessonPath(course), {
      thumbnailMediaId: id,
    });
    if (member === detailsOnly) {
      assert.equal(answer.status, 403, JSON.stringify(answer.body));
      assert.equal(await storedThumbnail(course), null);
    } else {
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      assert.equal(await storedThumbnail(course), id);
    }
  }
});

await test("a learner's course overview carries each lesson's picture", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const id = await picture();
  await admin.patch(lessonPath(course, 1), { thumbnailMediaId: id });

  const { client } = await signedUpLearner(flow);
  assert.equal((await enrollForFree(client, course)).status, 200);
  const overview = await client.get<{
    sections: {
      lessons?: { id: string; thumbnailMediaId?: string | null }[];
    }[];
  }>(`/v1/courses/${course.slug}/overview`);
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  const lessons = overview.body.data!.sections.flatMap((s) => s.lessons ?? []);
  const byId = new Map(lessons.map((lesson) => [lesson.id, lesson]));
  assert.equal(byId.get(course.lessons[0]!.id)?.thumbnailMediaId, null);
  assert.equal(byId.get(course.lessons[1]!.id)?.thumbnailMediaId, id);
});

await test("changing a lesson's picture keeps its version, so a save from the open Edit lesson page still goes through", async () => {
  const course = await createCourse(flow, { lessons: [{}] });
  const before = await admin.get<{
    sections: { lessons?: { id: string; detailsVersion?: number }[] }[];
  }>(`/v1/courses/${course.id}/editor`);
  const version = before.body
    .data!.sections.flatMap((s) => s.lessons ?? [])
    .find((lesson) => lesson.id === course.lessons[0]!.id)!.detailsVersion;

  const set = await admin.patch(lessonPath(course), {
    thumbnailMediaId: await picture(),
  });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const removed = await admin.patch(lessonPath(course), {
    thumbnailMediaId: null,
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));

  // The page still holds the version it opened with.
  const saved = await admin.patch(lessonPath(course), {
    title: "Saved after the picture changed",
    expectedDetailsVersion: version,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
});

await flow.close();
