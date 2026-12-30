/// <reference types="node" />
/**
 * Which failed token renewals mean the learner's access ended (the lesson
 * then says so), and which are only the line or a server in trouble (the
 * player goes on trying). The rule is the web app's, which has no unit tests
 * of its own.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isPlaybackAccessRefusal,
  onPlaybackAccessRefused,
  PLAYBACK_TOKEN_FAILED,
  tellPlaybackAccessRefused,
} from "../../../../../../apps/web/src/learning/playbackAccessRefused";

const answer = (status: number, code: string) =>
  Object.assign(new Error(code), { status, code });

describe("a renewal the API refused", () => {
  it("is the end of the learner's access", () => {
    assert.ok(isPlaybackAccessRefusal(answer(403, "COURSE_ACCESS_DENIED")));
    assert.ok(isPlaybackAccessRefusal(answer(401, "UNAUTHORIZED")));
  });

  it("is also a lesson or course that is not published any more", () => {
    assert.ok(isPlaybackAccessRefusal(answer(404, "COURSE_NOT_FOUND")));
    assert.ok(isPlaybackAccessRefusal(answer(404, "LESSON_NOT_FOUND")));
    // An address nobody knows, or a lesson without a video, says neither.
    assert.ok(!isPlaybackAccessRefusal(answer(404, PLAYBACK_TOKEN_FAILED)));
    assert.ok(!isPlaybackAccessRefusal(answer(404, "MEDIA_NOT_FOUND")));
  });

  it("is not a slow or missing line, or a server in trouble", () => {
    for (const error of [
      new TypeError("Failed to fetch"),
      new DOMException("signal timed out", "TimeoutError"),
      answer(0, "NETWORK_UNAVAILABLE"),
      answer(429, "RATE_LIMITED"),
      answer(502, "BAD_GATEWAY"),
      answer(503, "CDN_NOT_CONFIGURED"),
      undefined,
    ]) {
      assert.equal(isPlaybackAccessRefusal(error), false, String(error));
    }
  });

  it("is not a 403 of someone else's, such as a network's sign-in page", () => {
    for (const status of [401, 403]) {
      const error = answer(status, PLAYBACK_TOKEN_FAILED);
      assert.equal(isPlaybackAccessRefusal(error), false);
    }
  });

  it("is told to every player on the page until it leaves", () => {
    const told: unknown[] = [];
    const lesson = { courseSlug: "course", lessonNumber: 2 };
    const leave = onPlaybackAccessRefused((refused) => told.push(refused));
    tellPlaybackAccessRefused(lesson);
    leave();
    tellPlaybackAccessRefused(lesson);
    assert.deepEqual(told, [lesson]);
  });
});
