import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createPreviewCache,
  NO_PREVIEW_TTL_MS,
  PREVIEW_TTL_MS,
} from "./link-preview.cache.ts";
import type { LinkPreviewData } from "./link-preview.fetch.ts";

const found: LinkPreviewData = {
  url: "http://site.test/page",
  siteName: "site.test",
  title: "Page",
  description: null,
  imageUrl: null,
};

/** A cache on a clock and a fetch the test answers by hand. */
function setUp() {
  const clock = { now: 0 };
  const asked: ((value: LinkPreviewData | null) => void)[] = [];
  const read = createPreviewCache(
    () => new Promise((resolve) => asked.push(resolve)),
    () => clock.now,
  );
  return { clock, asked, read };
}

void test("joins requests for a link while its first fetch runs", async () => {
  const { asked, read } = setUp();
  const first = read(found.url);
  const second = read(found.url);
  void read("http://site.test/other");
  assert.equal(asked.length, 2);
  asked[0]!(found);
  assert.deepEqual(await Promise.all([first, second]), [found, found]);
});

void test("keeps a preview for an hour", async () => {
  const { clock, asked, read } = setUp();
  const first = read(found.url);
  asked[0]!(found);
  await first;
  clock.now = PREVIEW_TTL_MS - 1;
  assert.deepEqual(await read(found.url), found);
  assert.equal(asked.length, 1);
  clock.now = PREVIEW_TTL_MS;
  void read(found.url);
  assert.equal(asked.length, 2);
});

void test("keeps a failure only for a short time", async () => {
  const { clock, asked, read } = setUp();
  const first = read(found.url);
  asked[0]!(null);
  assert.equal(await first, null);
  clock.now = NO_PREVIEW_TTL_MS - 1;
  assert.equal(await read(found.url), null);
  assert.equal(asked.length, 1);
  clock.now = NO_PREVIEW_TTL_MS;
  const again = read(found.url);
  assert.equal(asked.length, 2);
  asked[1]!(found);
  assert.deepEqual(await again, found);
});
