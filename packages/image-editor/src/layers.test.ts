import assert from "node:assert/strict";
import { test } from "node:test";

import { outputSize, viewMatrix } from "./frame.ts";
import {
  addLayer,
  boxBetween,
  boxCorners,
  dragCorner,
  inBox,
  layerAt,
  lineBetween,
  raiseLayer,
  removeLayers,
  scaleBox,
  tidyAngle,
} from "./layers.ts";
import { apply, IDENTITY, scaleOf } from "./matrix.ts";
import { blurBlock, coveredBox, outputMatrix } from "./render.ts";
import { traceShape } from "./shapes.ts";
import { addPoint, strokeTouches, tracePoints } from "./stroke.ts";
import { breakLines, readableOn, textBox } from "./text.ts";
import {
  NO_EDITS,
  NO_FRAME,
  SHAPE_KINDS,
  type BlurLayer,
  type Frame,
  type StrokeLayer,
  type TextLayer,
} from "./types.ts";

const near = (a: number, b: number, slack = 0.01) =>
  assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`);

const blur = (over: Partial<BlurLayer> = {}): BlurLayer => ({
  id: "blur",
  kind: "blur",
  effect: "blur",
  region: "rectangle",
  strength: 50,
  opacity: 1,
  x: 100,
  y: 100,
  width: 80,
  height: 40,
  rotation: 0,
  ...over,
});

const stroke = (points: number[], size = 10): StrokeLayer => ({
  id: "stroke",
  kind: "stroke",
  tool: "pen",
  color: "#ff0000",
  size,
  opacity: 1,
  points,
});

const text: TextLayer = {
  id: "text",
  kind: "text",
  text: "Hello",
  font: "sans",
  align: "center",
  color: "#ffffff",
  background: "none",
  size: 20,
  wrap: 200,
  opacity: 1,
  x: 0,
  y: 0,
  width: 60,
  height: 26,
  rotation: 0,
};

/** Every letter 10 wide. */
const measure = (line: string) => [...line].length * 10;

await test("a point is found in a turned box, not beside it", () => {
  const box = blur({ rotation: Math.PI / 2 });
  assert.ok(inBox(box, { x: 100, y: 135 }, 0));
  assert.ok(!inBox(box, { x: 135, y: 100 }, 0));
  assert.ok(inBox(box, { x: 125, y: 100 }, 6));
});

await test("the layer on top is the one found", () => {
  const under = blur({ id: "under" });
  const over = stroke([90, 100, 110, 100]);
  assert.equal(layerAt([under, over], { x: 100, y: 100 }, 0)?.id, "stroke");
  assert.equal(
    layerAt([under, over], { x: 100, y: 100 }, 0, (l) => l.kind === "blur")?.id,
    "under",
  );
  assert.equal(layerAt([under], { x: 300, y: 300 }, 5), null);
});

await test("a dragged corner leaves the opposite one where it was", () => {
  const box = blur({ rotation: 0.4 });
  const before = boxCorners(box, IDENTITY);
  const after = dragCorner(box, { sx: 1, sy: 1 }, { x: 190, y: 170 }, true, 8);
  const corners = boxCorners(after, IDENTITY);
  near(corners[0]!.x, before[0]!.x);
  near(corners[0]!.y, before[0]!.y);
  near(corners[2]!.x, 190);
  near(corners[2]!.y, 170);
});

await test("text keeps its shape when a corner is dragged, letters and all", () => {
  const bigger = dragCorner(text, { sx: 1, sy: 1 }, { x: 90, y: 39 }, false, 8);
  near(bigger.width / bigger.height, text.width / text.height);
  near(bigger.size / text.size, bigger.width / text.width);
  near(bigger.wrap / text.wrap, bigger.width / text.width);
});

await test("a box can't be made so small it is lost", () => {
  const tiny = dragCorner(blur(), { sx: 1, sy: 1 }, { x: 0, y: 0 }, true, 12);
  near(tiny.width, 12);
  near(tiny.height, 12);
  assert.equal(scaleBox(blur(), 2).width, 160);
});

await test("a box drawn on a turned, mirrored picture is where it was drawn", () => {
  const matrix = viewMatrix(
    { width: 400, height: 300 },
    { ...NO_FRAME, turns: 1, flip: true },
  );
  const from = { x: 50, y: 60 };
  const to = { x: 120, y: 200 };
  const box = boxBetween(from, to, matrix, false);
  const a = apply(matrix, from);
  const b = apply(matrix, to);
  const xs = boxCorners(box, matrix).map((p) => p.x);
  const ys = boxCorners(box, matrix).map((p) => p.y);
  near(Math.min(...xs), Math.min(a.x, b.x));
  near(Math.max(...xs), Math.max(a.x, b.x));
  near(Math.min(...ys), Math.min(a.y, b.y));
  near(Math.max(...ys), Math.max(a.y, b.y));
  const square = boxBetween(from, to, matrix, true);
  near(square.width, square.height);
});

await test("an arrow points from where it began to where it ended", () => {
  const arrow = lineBetween({ x: 10, y: 10 }, { x: 10, y: 110 }, 6);
  near(arrow.width, 100);
  near(arrow.rotation, Math.PI / 2);
  near(arrow.x, 10);
  near(arrow.y, 60);
});

await test("angles are kept between -180 and 180 degrees", () => {
  near(tidyAngle(3 * Math.PI), Math.PI);
  near(tidyAngle(-2.5 * Math.PI), -Math.PI / 2);
});

await test("layers are added, raised to the top and removed", () => {
  const one = addLayer(NO_EDITS, blur({ id: "one" }));
  const two = addLayer(one, blur({ id: "two" }));
  assert.deepEqual(
    raiseLayer(two, "one").layers.map((l) => l.id),
    ["two", "one"],
  );
  assert.equal(raiseLayer(two, "two"), two);
  assert.deepEqual(
    removeLayers(two, new Set(["one"])).layers.map((l) => l.id),
    ["two"],
  );
  assert.equal(removeLayers(two, new Set(["none"])), two);
});

await test("the eraser touches a line by its edge, not only its middle", () => {
  const line = stroke([0, 0, 100, 0], 20);
  assert.ok(strokeTouches(line, { x: 50, y: 12 }, 4));
  assert.ok(!strokeTouches(line, { x: 50, y: 30 }, 4));
  assert.ok(strokeTouches(stroke([5, 5]), { x: 8, y: 5 }, 1));
});

await test("a sharp corner stays sharp: the line passes by it", () => {
  // Down and then across, a point every 2 pixels, as a finger draws an L.
  const points: number[] = [];
  for (let y = 0; y <= 40; y += 2) points.push(0, y);
  for (let x = 2; x <= 40; x += 2) points.push(x, 40);
  let nearest = Number.POSITIVE_INFINITY;
  let from = { x: 0, y: 0 };
  const pass = (x: number, y: number) => {
    nearest = Math.min(nearest, Math.hypot(x, y - 40));
    from = { x, y };
  };
  tracePoints(
    {
      moveTo: pass,
      lineTo: pass,
      quadraticCurveTo: (cx, cy, x, y) => {
        // The curve's middle.
        pass(from.x / 4 + cx / 2 + x / 4, from.y / 4 + cy / 2 + y / 4);
        pass(x, y);
      },
    },
    points,
  );
  assert.ok(nearest < 1.5, `${nearest} from the corner`);
});

await test("points closer than the minimum are left out", () => {
  const points: number[] = [];
  assert.ok(addPoint(points, { x: 0, y: 0 }, 2));
  assert.ok(!addPoint(points, { x: 1, y: 0 }, 2));
  assert.ok(addPoint(points, { x: 3, y: 0 }, 2));
  assert.deepEqual(points, [0, 0, 3, 0]);
});

await test("a tap draws a dot and a line ends where the finger did", () => {
  const calls: string[] = [];
  const path = {
    moveTo: (x: number, y: number) => calls.push(`M${x},${y}`),
    lineTo: (x: number, y: number) => calls.push(`L${x},${y}`),
    quadraticCurveTo: (a: number, b: number, x: number, y: number) =>
      calls.push(`Q${a},${b},${x},${y}`),
  };
  tracePoints(path, [4, 5]);
  assert.deepEqual(calls, ["M4,5", "L4,5"]);
  calls.length = 0;
  tracePoints(path, [0, 0, 10, 0, 20, 10]);
  assert.deepEqual(calls, ["M0,0", "Q10,0,15,5", "L20,10"]);
});

await test("every shape stays in its box", () => {
  for (const shape of SHAPE_KINDS) {
    const xs: number[] = [];
    const ys: number[] = [];
    const note = (x: number, y: number) => {
      xs.push(x);
      ys.push(y);
    };
    traceShape(
      {
        moveTo: note,
        lineTo: note,
        // Curve handles may reach out of the box; their ends may not.
        quadraticCurveTo: (_a, _b, x, y) => note(x, y),
        bezierCurveTo: (_a, _b, _c, _d, x, y) => note(x, y),
        ellipse: (x, y, rx, ry) => {
          note(x - rx, y - ry);
          note(x + rx, y + ry);
        },
        closePath: () => {},
      },
      shape,
      200,
      100,
      8,
    );
    assert.ok(Math.max(...xs.map(Math.abs)) <= 100.01, shape);
    assert.ok(Math.max(...ys.map(Math.abs)) <= 50.01, shape);
  }
});

await test("text breaks at spaces, and in a word only when it must", () => {
  assert.deepEqual(breakLines("one two three", 80, measure), [
    "one two",
    "three",
  ]);
  assert.deepEqual(breakLines("abcdefghij", 40, measure), [
    "abcd",
    "efgh",
    "ij",
  ]);
  assert.deepEqual(breakLines("a\n\nb", 40, measure), ["a", "", "b"]);
});

await test("a family emoji is never cut in two", () => {
  const family = "👨‍👩‍👧‍👦";
  const lines = breakLines(family + family, 1, () => 100);
  assert.deepEqual(lines, [family, family]);
});

await test("a text's box grows with its lines and its background", () => {
  const one = textBox(text, measure);
  const two = textBox({ ...text, text: "Hello\nthere" }, measure);
  near(two.height - one.height, 20 * 1.24);
  assert.ok(
    textBox({ ...text, background: "solid" }, measure).width > one.width,
  );
});

await test("letters on a light colour are black, on a dark one white", () => {
  assert.equal(readableOn("#ffffff"), "#000000");
  assert.equal(readableOn("#ffd60a"), "#000000");
  assert.equal(readableOn("#1c1c1e"), "#ffffff");
  assert.equal(readableOn("#0a84ff"), "#ffffff");
});

await test("a blur covers the whole pixels of its box, on the picture only", () => {
  assert.deepEqual(coveredBox([1, 0, 0, 1, 10, 10], 40, 10, 100, 100), {
    x: 0,
    y: 5,
    width: 30,
    height: 10,
  });
  assert.equal(coveredBox([1, 0, 0, 1, -50, 10], 40, 10, 100, 100), null);
});

await test("a blur looks alike at any size and is never too fine to hide", () => {
  near(blurBlock(50, 4000) / 4000, blurBlock(50, 1000) / 1000);
  assert.ok(blurBlock(0, 1000) >= 8);
  assert.ok(blurBlock(100, 1000) > blurBlock(20, 1000));
  assert.ok(blurBlock(0, 100) >= 4);
});

await test("cropping after blurring does not make the blur finer", () => {
  // Counted on the picture itself: 20 squares along a blurred number stay 20.
  const source = { width: 4000, height: 3000 };
  const squares = (frame: Frame) => {
    const matrix = outputMatrix(
      source,
      { ...NO_EDITS, frame },
      outputSize(source, frame, 1600).width,
    );
    const block = blurBlock(
      50,
      Math.max(source.width, source.height) * scaleOf(matrix),
    );
    return block / scaleOf(matrix);
  };
  near(
    squares(NO_FRAME),
    squares({ ...NO_FRAME, crop: { x: 0, y: 0, width: 400, height: 300 } }),
  );
});
