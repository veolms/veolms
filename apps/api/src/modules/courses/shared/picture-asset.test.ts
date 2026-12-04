import assert from "node:assert/strict";
import { test } from "node:test";

import { isPictureAsset } from "./picture-asset.ts";

await test("an uploaded jpeg, png, webp, gif or avif is a picture", () => {
  for (const mime of [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "image/avif",
  ]) {
    assert.equal(isPictureAsset({ type: "image", mime_type: mime }), true);
  }
});

await test("a missing asset, a video or an svg is not a picture", () => {
  assert.equal(isPictureAsset(null), false);
  assert.equal(isPictureAsset(undefined), false);
  assert.equal(
    isPictureAsset({ type: "video", mime_type: "video/mp4" }),
    false,
  );
  assert.equal(
    isPictureAsset({ type: "image", mime_type: "image/svg+xml" }),
    false,
  );
  // An image's bytes stored under another kind (a document) do not count.
  assert.equal(
    isPictureAsset({ type: "document", mime_type: "image/png" }),
    false,
  );
});
