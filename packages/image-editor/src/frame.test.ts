import assert from "node:assert/strict";
import { test } from "node:test";

import {
  cropFits,
  cropRect,
  flipFrame,
  largestCrop,
  moveCrop,
  outputSize,
  resizeCrop,
  rotateFrame,
  settleCrop,
  straightenFrame,
  turnedSize,
  viewMatrix,
} from "./frame.ts";
import {
  apply,
  applyVector,
  compose,
  invert,
  pictureAngle,
  rotation,
  translation,
  viewAngle,
} from "./matrix.ts";
import { NO_FRAME, type Frame, type Point, type Rect } from "./types.ts";

const SOURCE = { width: 400, height: 300 };

function near(a: number, b: number, slack = 0.01) {
  assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`);
}

function nearPoint(a: Point, b: Point) {
  near(a.x, b.x);
  near(a.y, b.y);
}

/** Where a point of the picture ends up in the result. */
const shown = (frame: Frame, point: Point) =>
  apply(viewMatrix(SOURCE, frame), point);

await test("an untouched picture is shown as it is", () => {
  nearPoint(shown(NO_FRAME, { x: 12, y: 34 }), { x: 12, y: 34 });
  assert.deepEqual(outputSize(SOURCE, NO_FRAME, 4096), SOURCE);
});

await test("a quarter turn clockwise puts the top left corner top right", () => {
  const frame = rotateFrame(SOURCE, NO_FRAME, 1);
  assert.deepEqual(turnedSize(SOURCE, frame), { width: 300, height: 400 });
  nearPoint(shown(frame, { x: 0, y: 0 }), { x: 300, y: 0 });
  nearPoint(shown(frame, { x: 400, y: 0 }), { x: 300, y: 400 });
});

await test("four quarter turns, either way, come back to the start", () => {
  for (const direction of [1, -1] as const) {
    let frame: Frame = {
      ...NO_FRAME,
      flip: true,
      crop: { x: 10, y: 20, width: 100, height: 50 },
    };
    const start = frame;
    for (let i = 0; i < 4; i += 1) {
      frame = rotateFrame(SOURCE, frame, direction);
    }
    assert.deepEqual(frame, start);
  }
});

await test("a turn and a flip keep the same part of the picture", () => {
  const start: Frame = {
    ...NO_FRAME,
    crop: { x: 30, y: 40, width: 120, height: 80 },
  };
  // The picture's point in the middle of what is kept, after each step.
  const middleOf = (frame: Frame) => {
    const crop = cropRect(SOURCE, frame);
    return apply(invert(viewMatrix(SOURCE, frame)), {
      x: crop.width / 2,
      y: crop.height / 2,
    });
  };
  const expected = middleOf(start);
  let frame = start;
  for (const step of ["turn", "flip", "back", "flip", "turn"] as const) {
    frame =
      step === "flip"
        ? flipFrame(SOURCE, frame)
        : rotateFrame(SOURCE, frame, step === "turn" ? 1 : -1);
    nearPoint(middleOf(frame), expected);
    assert.ok(cropFits(cropRect(SOURCE, frame), turnedSize(SOURCE, frame), 0));
  }
});

await test("turning a mirrored picture clockwise turns it clockwise on screen", () => {
  const mirrored = flipFrame(SOURCE, NO_FRAME);
  const point = { x: 25, y: 60 };
  const before = shown(mirrored, point);
  const after = shown(rotateFrame(SOURCE, mirrored, 1), point);
  // Clockwise: (x, y) goes to (height - y, x).
  nearPoint(after, { x: SOURCE.height - before.y, y: before.x });
});

await test("a flip of a straightened picture mirrors what was shown", () => {
  const straightened = straightenFrame(SOURCE, NO_FRAME, 10, {
    x: 0,
    y: 0,
    ...SOURCE,
  });
  const point = { x: 180, y: 120 };
  const crop = cropRect(SOURCE, straightened);
  const before = shown(straightened, point);
  const after = shown(flipFrame(SOURCE, straightened), point);
  nearPoint(after, { x: crop.width - before.x, y: before.y });
});

await test("straightening never shows an empty corner, at any angle", () => {
  const whole: Rect = { x: 0, y: 0, ...SOURCE };
  for (let angle = -45; angle <= 45; angle += 5) {
    const frame = straightenFrame(SOURCE, NO_FRAME, angle, whole);
    assert.ok(cropFits(cropRect(SOURCE, frame), SOURCE, angle), `${angle}°`);
    if (angle !== 0) {
      const crop = settleCrop(SOURCE, frame, cropRect(SOURCE, frame))!;
      assert.ok(cropFits(crop, SOURCE, angle, 0.05), `${angle}° settled`);
    }
  }
});

await test("straightening back to 0 brings the whole picture back", () => {
  const whole: Rect = { x: 0, y: 0, ...SOURCE };
  const tilted = straightenFrame(SOURCE, NO_FRAME, 20, whole);
  assert.ok(cropRect(SOURCE, tilted).width < SOURCE.width);
  assert.deepEqual(straightenFrame(SOURCE, tilted, 0, whole), NO_FRAME);
});

await test("the largest square and the largest 16:9 fit the picture", () => {
  assert.deepEqual(largestCrop(SOURCE, NO_FRAME, 1), {
    x: 50,
    y: 0,
    width: 300,
    height: 300,
  });
  const wide = largestCrop(SOURCE, NO_FRAME, 16 / 9);
  near(wide.width, 400);
  near(wide.height, 225);
});

await test("a crop is moved up to the edge and slides along it", () => {
  const crop: Rect = { x: 10, y: 10, width: 100, height: 100 };
  const moved = moveCrop(crop, -500, 40, SOURCE, 0);
  near(moved.x, 0);
  near(moved.y, 50);
  near(moved.width, 100);
});

await test("a dragged corner stops at the edge; the other corner stays", () => {
  const crop: Rect = { x: 100, y: 100, width: 100, height: 100 };
  const grown = resizeCrop(crop, "se", 1000, 20, SOURCE, 0, null);
  near(grown.x, 100);
  near(grown.x + grown.width, 400);
  near(grown.height, 120);
  const shrunk = resizeCrop(crop, "nw", 1000, 1000, SOURCE, 0, null);
  near(shrunk.x + shrunk.width, 200);
  near(shrunk.width, 16);
});

await test("a crop with a shape keeps it whichever handle is dragged", () => {
  const crop: Rect = { x: 100, y: 100, width: 120, height: 60 };
  for (const handle of ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const) {
    const next = resizeCrop(crop, handle, 13, -7, SOURCE, 0, 2);
    near(next.width / next.height, 2, 0.001);
    assert.ok(cropFits(next, SOURCE, 0), handle);
  }
});

await test("a crop kept is in whole pixels, so nothing is resampled", () => {
  assert.deepEqual(
    settleCrop(SOURCE, NO_FRAME, {
      x: 10.4,
      y: 20.6,
      width: 99.7,
      height: 50.2,
    }),
    { x: 10, y: 21, width: 100, height: 50 },
  );
  assert.equal(
    settleCrop(SOURCE, NO_FRAME, { x: 0.2, y: 0, width: 399.8, height: 300 }),
    null,
  );
});

await test("the result is never made larger, only smaller when asked", () => {
  const frame: Frame = {
    ...NO_FRAME,
    crop: { x: 0, y: 0, width: 200, height: 100 },
  };
  assert.deepEqual(outputSize(SOURCE, frame, 4096), {
    width: 200,
    height: 100,
  });
  assert.deepEqual(outputSize(SOURCE, frame, 50), { width: 50, height: 25 });
});

await test("a transform and its inverse cancel out", () => {
  const matrix = compose(
    compose(rotation(0.7), translation(30, -12)),
    [-1, 0, 0, 1, 5, 0],
  );
  nearPoint(apply(invert(matrix), apply(matrix, { x: 9, y: -4 })), {
    x: 9,
    y: -4,
  });
});

await test("something put on upright looks upright, however the picture is turned", () => {
  for (const turns of [0, 1, 2, 3] as const) {
    for (const flip of [false, true]) {
      const matrix = viewMatrix(SOURCE, { ...NO_FRAME, turns, flip });
      const inPicture = pictureAngle(matrix, 0);
      near(Math.cos(viewAngle(matrix, inPicture)), 1);
      // "Down" on it is down on screen.
      const down = applyVector(matrix, {
        x: -Math.sin(inPicture),
        y: Math.cos(inPicture),
      });
      near(down.x, 0);
      assert.ok(down.y > 0);
    }
  }
});
