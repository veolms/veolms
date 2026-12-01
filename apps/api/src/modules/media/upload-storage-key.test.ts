import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveUploadStorageKey } from "./media.service.ts";

const OWNER = "11111111-1111-4111-8111-111111111111";
const MEDIA = "22222222-2222-4222-8222-222222222222";

function keyFor(
  filename: string,
  type: "image" | "video" | "document",
  visibility: "public" | "protected" = "protected",
) {
  return resolveUploadStorageKey(
    OWNER,
    {
      filename,
      contentType: "text/html",
      fileSize: 10,
      type,
      visibility,
    } as never,
    MEDIA,
  );
}

await test("an upload's address never ends like a streaming manifest or a web page", () => {
  for (const ending of ["mpd", "m3u8", "html", "HTM", "svg", "xhtml", "js"]) {
    for (const type of ["image", "video", "document"] as const) {
      const key = keyFor(`a.${ending}`, type);
      assert.doesNotMatch(
        key,
        /\.(?:mpd|m3u8|html?|svg|xhtml|js)$/iu,
        `${type} named a.${ending} is stored as ${key}`,
      );
    }
  }
  assert.equal(
    keyFor("a.mpd", "document"),
    `protected/media/${OWNER}/${MEDIA}`,
  );
  assert.equal(
    keyFor("a.m3u8", "image"),
    `protected/thumbnails/${MEDIA}/original.bin`,
  );
});

await test("ordinary uploads keep their ending", () => {
  assert.equal(
    keyFor("lesson.mp4", "video"),
    `protected/media/${OWNER}/${MEDIA}.mp4`,
  );
  assert.equal(
    keyFor("notes.pdf", "document"),
    `protected/media/${OWNER}/${MEDIA}.pdf`,
  );
  assert.equal(
    keyFor("cover.png", "image"),
    `protected/thumbnails/${MEDIA}/original.png`,
  );
});
