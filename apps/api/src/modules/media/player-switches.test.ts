import { test } from "node:test";
import assert from "node:assert/strict";
import { loadServerConfig } from "@veolms/config";
import {
  heroVideoPlaybackSchema,
  PLAYER_SWITCHES,
  playerSwitchSettings,
  videoPlaybackBootstrapQuerySchema,
  videoPlaybackBootstrapSchema,
} from "@veolms/contracts";
import { createMediaService } from "./media.service.ts";

const MEDIA_ID = "550e8400-e29b-41d4-a716-446655440001";

/** One published course whose first lesson has a finished video. */
const database = {
  selectFrom(table: string) {
    const rows: Record<string, unknown> = {
      courses: {
        id: "c1",
        slug: "course",
        status: "published",
        creator_id: "someone",
      },
      course_lessons: {
        lesson_id: "lesson-1",
        course_id: "c1",
        course_slug: "course",
        course_status: "published",
        lesson_title: "Lesson",
        duration_seconds: 61,
        is_preview: true,
        content_media_id: MEDIA_ID,
        media_type: "video",
        media_status: "ready",
        media_storage_key: "protected/x",
      },
      video_jobs: { id: "job-1", video_id: MEDIA_ID, status: "completed" },
      video_outputs: {
        id: "out-1",
        master_playlist_path: "transcoded/x/master.m3u8",
      },
    };
    const query: Record<string, unknown> = {
      executeTakeFirst: async () => rows[table],
      execute: async () => [],
    };
    for (const step of [
      "select",
      "selectAll",
      "innerJoin",
      "leftJoin",
      "where",
      "orderBy",
      "offset",
      "limit",
    ]) {
      query[step] = () => query;
    }
    return query;
  },
};

function serviceWith(env: Record<string, string>) {
  return createMediaService({
    database: database as never,
    services: {
      config: loadServerConfig({ NODE_ENV: "test", ...env }),
      storage: {
        getCdnHlsTokenTtlSeconds: () => 300,
        getCdnObjectUrl: (key: string) => `https://cdn.test/${key}`,
        isCdnPublicKey: () => true,
        getObject: async () => null,
        headObject: async () => null,
      },
    } as never,
  });
}

const learner = { id: "learner-1", roles: ["admin"] };
const asset = {
  id: MEDIA_ID,
  type: "video",
  status: "ready",
  storageKey: "protected/x",
  durationSeconds: 61,
};

void test("a player change is turned off in every start answer by its name", async () => {
  const service = serviceWith({
    PLAYER_SWITCHES_OFF: " loaderUntilPicture , notAChange,",
  });
  const asked = await service.getPlaybackBootstrap("course", 1, learner, {
    playerSwitches: true,
  });
  assert.deepEqual(asked.playerSwitchesOff, ["loaderUntilPicture"]);
  assert.ok(videoPlaybackBootstrapSchema.safeParse(asked).success);
  // The home page's video, a course's trailer and a session's recording.
  const video = await service.getVideoAssetPlayback(asset as never, {
    mediaKey: "home",
  });
  assert.deepEqual(video.playerSwitchesOff, ["loaderUntilPicture"]);
  assert.ok(heroVideoPlaybackSchema.safeParse(video).success);
});

void test("a page that does not ask for the switches gets the answer it knows", async () => {
  const answer = await serviceWith({
    PLAYER_SWITCHES_OFF: "loaderUntilPicture",
  }).getPlaybackBootstrap("course", 1, learner);
  assert.equal("playerSwitchesOff" in answer, false);
});

void test("with nothing turned off nothing is sent", async () => {
  const service = serviceWith({});
  const answer = await service.getPlaybackBootstrap("course", 1, learner, {
    playerSwitches: true,
  });
  assert.equal("playerSwitchesOff" in answer, false);
  const video = await service.getVideoAssetPlayback(asset as never, {
    mediaKey: "home",
  });
  assert.equal("playerSwitchesOff" in video, false);
});

void test("the page turns off what it knows and ignores the rest", () => {
  assert.deepEqual(playerSwitchSettings(undefined), {});
  assert.deepEqual(
    playerSwitchSettings(["aLaterChange", ...PLAYER_SWITCHES]),
    Object.fromEntries(PLAYER_SWITCHES.map((name) => [name, false])),
  );
});

void test("a name from a newer API does not make the start answer invalid", () => {
  const answer = {
    version: 1,
    courseSlug: "course",
    lessonId: "l1",
    mediaKey: "m",
    manifestUrl: "/x.m3u8",
    source: "paid-bootstrap-api",
    playerSwitchesOff: ["aLaterChange"],
  };
  assert.ok(videoPlaybackBootstrapSchema.safeParse(answer).success);
  assert.equal(
    videoPlaybackBootstrapQuerySchema.parse({ playerSwitches: "1" })
      .playerSwitches,
    "1",
  );
  // An older API leaves out what it does not know of the question.
  assert.deepEqual(videoPlaybackBootstrapQuerySchema.parse({ later: "1" }), {});
});
