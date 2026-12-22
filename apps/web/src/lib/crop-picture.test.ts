import assert from "node:assert/strict";
import test from "node:test";

import { pictureCanvasToFile } from "./crop-picture.ts";

/** A canvas whose browser can write only these types; others become PNG. */
const drawing = (canWrite: string[]) => {
  const canvas = {
    width: 10,
    height: 10,
    toBlob: (done: (blob: Blob) => void, type: string) =>
      done(
        new Blob(["x"], { type: canWrite.includes(type) ? type : "image/png" }),
      ),
  } as unknown as HTMLCanvasElement;
  const context = {
    fillRect() {},
  } as unknown as CanvasRenderingContext2D;
  return [canvas, context] as const;
};

test("a browser that writes WebP gives a WebP file", async () => {
  const file = await pictureCanvasToFile(
    ...drawing(["image/webp", "image/jpeg"]),
    "me.heic",
    0.8,
  );
  assert.equal(file.type, "image/webp");
  assert.equal(file.name, "me.webp");
});

test("Safari, which cannot write WebP, gives a file typed as what it is", async () => {
  const file = await pictureCanvasToFile(
    ...drawing(["image/jpeg"]),
    "me.png",
    0.8,
  );
  assert.equal(file.type, "image/jpeg");
  assert.equal(file.name, "me.jpg");
});
