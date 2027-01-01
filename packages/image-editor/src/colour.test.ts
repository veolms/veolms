import assert from "node:assert/strict";
import { test } from "node:test";

import { applyLook, autoAdjust, chain, lookOf, PLAIN } from "./colour.ts";
import {
  FILTER_IDS,
  NO_ADJUSTMENTS,
  NO_EDITS,
  hasEdits,
  type Adjustments,
} from "./types.ts";

/** One pixel through the adjustments. */
function pixel(
  rgb: [number, number, number],
  adjust: Partial<Adjustments>,
): [number, number, number] {
  const look = lookOf({ ...NO_ADJUSTMENTS, ...adjust });
  if (!look) return rgb;
  const data = new Uint8ClampedArray([...rgb, 255]);
  applyLook(data, 1, 1, look, 1);
  return [data[0]!, data[1]!, data[2]!];
}

await test("no adjustment is no look at all", () => {
  assert.equal(lookOf(NO_ADJUSTMENTS), null);
  assert.equal(
    lookOf({ ...NO_ADJUSTMENTS, filter: "noir", filterStrength: 0 }),
    null,
  );
  assert.equal(hasEdits(NO_EDITS), false);
});

await test("vignette and opacity are edits although no colour changes", () => {
  for (const change of [{ vignette: 20 }, { opacity: 60 }]) {
    const adjust = { ...NO_ADJUSTMENTS, ...change };
    assert.equal(lookOf(adjust), null);
    assert.equal(hasEdits({ ...NO_EDITS, adjust }), true);
  }
});

await test("chaining with the plain matrix changes nothing", () => {
  const some = [0.5, 0.1, 0, 0.2, 0, 1.2, 0.1, 0, 0.3, 0, 0.9, -0.1];
  assert.deepEqual(chain(some, PLAIN), some);
  assert.deepEqual(chain(PLAIN, some), some);
});

await test("grey stays grey through saturation, black and white stay put", () => {
  assert.deepEqual(pixel([128, 128, 128], { saturation: 80 }), [128, 128, 128]);
  assert.deepEqual(pixel([0, 0, 0], { saturation: -50 }), [0, 0, 0]);
  assert.deepEqual(
    pixel([255, 255, 255], { saturation: 100 }),
    [255, 255, 255],
  );
});

await test("no saturation left is black and white", () => {
  const [r, g, b] = pixel([200, 60, 30], { saturation: -100 });
  assert.ok(Math.abs(r - g) <= 1 && Math.abs(g - b) <= 1);
});

await test("contrast moves away from the middle, brightness moves up", () => {
  assert.ok(pixel([60, 60, 60], { contrast: 50 })[0] < 60);
  assert.ok(pixel([200, 200, 200], { contrast: 50 })[0] > 200);
  assert.ok(pixel([60, 60, 60], { contrast: -50 })[0] > 60);
  assert.ok(pixel([100, 100, 100], { brightness: 30 })[0] > 100);
  assert.ok(pixel([100, 100, 100], { brightness: -30 })[0] < 100);
});

await test("warmth adds red and takes blue, tint takes green", () => {
  const [r, , b] = pixel([120, 120, 120], { warmth: 60 });
  assert.ok(r > 120 && b < 120);
  const [, g] = pixel([120, 120, 120], { tint: 60 });
  assert.ok(g < 120);
});

await test("shadows lift the dark parts, highlights the light ones; black and white stay", () => {
  const dark = pixel([60, 60, 60], { shadows: 100 })[0] - 60;
  const light = pixel([220, 220, 220], { shadows: 100 })[0] - 220;
  assert.ok(dark > 25 && dark > light * 2);
  assert.deepEqual(pixel([0, 0, 0], { shadows: 100 }), [0, 0, 0]);
  assert.deepEqual(
    pixel([255, 255, 255], { highlights: -100 }),
    [255, 255, 255],
  );
  assert.ok(pixel([200, 200, 200], { highlights: -100 })[0] < 180);
});

await test("every filter at no strength is the picture as it was", () => {
  for (const filter of FILTER_IDS) {
    assert.deepEqual(
      pixel([40, 130, 220], { filter, filterStrength: 0 }),
      [40, 130, 220],
    );
    if (filter === "none") continue;
    assert.notDeepEqual(pixel([40, 130, 220], { filter }), [40, 130, 220]);
  }
});

await test("see-through pixels keep their transparency", () => {
  const look = lookOf({ ...NO_ADJUSTMENTS, brightness: 40 })!;
  const data = new Uint8ClampedArray([10, 20, 30, 0, 10, 20, 30, 77]);
  applyLook(data, 2, 1, look, 1);
  assert.equal(data[3], 0);
  assert.equal(data[7], 77);
});

await test("sharpening strengthens an edge and leaves flat parts alone", () => {
  const look = lookOf({ ...NO_ADJUSTMENTS, sharpness: 50 })!;
  const row = [100, 100, 100, 160, 160, 160];
  const data = new Uint8ClampedArray(row.flatMap((v) => [v, v, v, 255]));
  applyLook(data, 6, 1, look, 1);
  assert.equal(data[0], 100);
  assert.ok(data[8]! < 100);
  assert.ok(data[12]! > 160);
  assert.equal(data[20], 160);
});

await test("a picture done in strips is the picture done at once", () => {
  const look = lookOf({ ...NO_ADJUSTMENTS, sharpness: 70, contrast: 20 })!;
  const width = 9;
  const height = 24;
  const make = () =>
    Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) =>
      i % 4 === 3 ? 255 : (i * 37 + (i >> 3) * 11) % 256,
    );
  const once = make();
  applyLook(once, width, height, look, 2);
  const original = make();
  const strips = new Uint8ClampedArray(original.length);
  for (let top = 0; top < height; top += 8) {
    const copy = original.slice();
    applyLook(copy, width, height, look, 2, top, top + 8);
    strips.set(
      copy.subarray(top * width * 4, (top + 8) * width * 4),
      top * width * 4,
    );
  }
  assert.deepEqual(strips, once);
});

await test("Auto brightens a dark picture and leaves a good one nearly alone", () => {
  const fill = (from: number, to: number) =>
    Uint8ClampedArray.from({ length: 256 * 4 }, (_, i) => {
      const v = from + ((to - from) * Math.floor(i / 4)) / 255;
      return i % 4 === 3
        ? 255
        : i % 4 === 0
          ? v + 30
          : i % 4 === 2
            ? v - 30
            : v;
    });
  const dark = autoAdjust(fill(5, 90));
  assert.ok(dark.brightness > 10 && dark.contrast > 10);
  const good = autoAdjust(fill(0, 255));
  assert.ok(Math.abs(good.brightness) <= 6 && good.contrast <= 6);
  assert.deepEqual(autoAdjust(new Uint8ClampedArray(16)), {
    brightness: 0,
    contrast: 0,
    saturation: 0,
  });
});
