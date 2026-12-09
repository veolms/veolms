// Run: node --test apps/web/src/chat/voiceSeekGesture.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createSeekGesture,
  shouldSeekOnPointerUp,
  stepSeekGesture,
} from "./voiceSeekGesture.ts";

await test("vertical touch drag yields to scroll without seeking", () => {
  const gesture = createSeekGesture(1, "touch", 120, 300);

  const tiny = stepSeekGesture(gesture, 121, 303);
  assert.deepEqual(tiny, {
    nextMode: "pending",
    shouldCapture: false,
    shouldSeek: false,
  });

  const vertical = stepSeekGesture(gesture, 122, 310);
  assert.deepEqual(vertical, {
    nextMode: "scroll",
    shouldCapture: false,
    shouldSeek: false,
  });
  gesture.mode = vertical.nextMode;

  assert.deepEqual(stepSeekGesture(gesture, 145, 312), {
    nextMode: "scroll",
    shouldCapture: false,
    shouldSeek: false,
  });
  assert.equal(
    shouldSeekOnPointerUp(gesture, { isPlaying: true, hasProgress: true }),
    false,
  );
});

await test("horizontal drag captures and seeks even when paused", () => {
  const gesture = createSeekGesture(2, "touch", 100, 300);

  const horizontal = stepSeekGesture(gesture, 112, 302);
  assert.deepEqual(horizontal, {
    nextMode: "seek",
    shouldCapture: true,
    shouldSeek: true,
  });
  gesture.mode = horizontal.nextMode;

  // Continued scrubbing stays locked to seek even with slight vertical drift.
  assert.deepEqual(stepSeekGesture(gesture, 130, 318), {
    nextMode: "seek",
    shouldCapture: false,
    shouldSeek: true,
  });
  assert.equal(
    shouldSeekOnPointerUp(gesture, { isPlaying: false, hasProgress: false }),
    true,
  );
});

await test("stationary touch tap does not paint wave while paused, but seeks while playing or via mouse", () => {
  const pausedTouchTap = createSeekGesture(3, "touch", 100, 300);
  assert.equal(
    shouldSeekOnPointerUp(pausedTouchTap, {
      isPlaying: false,
      hasProgress: false,
    }),
    false,
  );
  assert.equal(
    shouldSeekOnPointerUp(pausedTouchTap, {
      isPlaying: true,
      hasProgress: false,
    }),
    true,
  );
  assert.equal(
    shouldSeekOnPointerUp(pausedTouchTap, {
      isPlaying: false,
      hasProgress: true,
    }),
    true,
  );

  const mouseClick = createSeekGesture(4, "mouse", 100, 300);
  assert.equal(
    shouldSeekOnPointerUp(mouseClick, {
      isPlaying: false,
      hasProgress: false,
    }),
    true,
  );
});
