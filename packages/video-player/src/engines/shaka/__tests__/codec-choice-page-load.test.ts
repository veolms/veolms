/// <reference types="node" />
/**
 * What codec-choice.ts does by itself as a page loads it. The page is set up
 * before the import, which is this file's only one (each test file runs in
 * its own process, so the module is new).
 */
import assert from "node:assert/strict";
import { it } from "node:test";

function storage(entries: Record<string, unknown> = {}) {
  const kept = new Map(
    Object.entries(entries).map(([key, value]) => [key, JSON.stringify(value)]),
  );
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  };
}

it("cleans up what earlier versions stored, then reads ?videoCodec=", async () => {
  const device = storage({
    "veolms.av1FailedLessons": { "lesson-1": Date.now() },
    "veolms.videoCodecOverride": "h264",
  });
  const page = {
    window: globalThis,
    localStorage: device,
    sessionStorage: storage(),
    location: { href: "https://lessons.test/watch?videoCodec=av1" },
  };
  for (const [name, value] of Object.entries(page)) {
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }

  const { videoCodecOverride } = await import("../codec-choice");

  assert.equal(device.getItem("veolms.videoCodecOverride"), null);
  assert.equal(device.getItem("veolms.av1FailedLessons"), "{}");
  assert.equal(device.getItem("veolms.videoCodecStorageVersion"), "1");
  assert.equal(videoCodecOverride(), "av1");
});
