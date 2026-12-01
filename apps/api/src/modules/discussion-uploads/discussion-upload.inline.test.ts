import assert from "node:assert/strict";
import { test } from "node:test";

import {
  getDiscussionAttachmentDisposition,
  isShownInline,
  UPLOAD_CONTENT_SECURITY_POLICY,
} from "./discussion-upload.storage.ts";

await test("only pictures a browser merely paints, and videos, are shown in the page", () => {
  for (const type of ["image/png", "image/jpeg", "image/webp", "video/mp4"]) {
    assert.equal(isShownInline(type), true, type);
    assert.match(getDiscussionAttachmentDisposition(type, "a"), /^inline;/u);
  }
  // An SVG is an image, and a document that runs scripts.
  for (const type of [
    "image/svg+xml",
    "IMAGE/SVG+XML; charset=utf-8",
    "text/html",
    "application/xhtml+xml",
    "application/pdf",
  ]) {
    assert.equal(isShownInline(type), false, type);
    assert.match(
      getDiscussionAttachmentDisposition(type, "a.svg"),
      /^attachment;/u,
      type,
    );
  }
});

await test("a stored upload opened as a page runs no script", () => {
  assert.match(UPLOAD_CONTENT_SECURITY_POLICY, /default-src 'none'/u);
  assert.match(UPLOAD_CONTENT_SECURITY_POLICY, /\bsandbox\b/u);
  assert.doesNotMatch(UPLOAD_CONTENT_SECURITY_POLICY, /allow-scripts/u);
});
