import assert from "node:assert/strict";
import { test } from "node:test";
import { dashManifestKeyFor } from "@veolms/contracts/media-processing";
import { contentTypeFor, versionedManifestPath } from "./keys.ts";

const MASTER = "protected/transcoded/m/j-1/a1/master.m3u8";

test("the stored path says when an MPD lies beside the master", () => {
  const stored = versionedManifestPath(MASTER, "job", 2, { dash: true });
  assert.equal(stored, `${MASTER}?v=job-2&dash=1`);
  // The version the API reads stays clean.
  assert.equal(new URLSearchParams(stored.split("?")[1]).get("v"), "job-2");
  assert.equal(
    dashManifestKeyFor(stored),
    "protected/transcoded/m/j-1/a1/manifest.mpd",
  );
});

test("outputs without the flag have no MPD", () => {
  assert.equal(
    dashManifestKeyFor(versionedManifestPath(MASTER, "job", 1)),
    null,
  );
  assert.equal(dashManifestKeyFor(MASTER), null);
  assert.equal(dashManifestKeyFor("protected/transcoded/m/manifest.mpd"), null);
});

test("the MPD is served as DASH", () => {
  assert.equal(contentTypeFor("manifest.mpd"), "application/dash+xml");
});
