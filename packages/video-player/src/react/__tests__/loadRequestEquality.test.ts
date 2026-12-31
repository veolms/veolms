/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { areVideoSourcesLoadEquivalent } from "../loadRequestEquality";

const source = { id: "lesson-1", src: "https://x.test/1.mpd?v=1" };

describe("areVideoSourcesLoadEquivalent", () => {
  it("does not reload for the manifest copy sent with the same video", () => {
    const inlined = { ...source, inlinedManifest: "<MPD/>" };
    assert.equal(areVideoSourcesLoadEquivalent(inlined, { ...source }), true);
    assert.equal(areVideoSourcesLoadEquivalent({ ...source }, inlined), true);
  });

  it("reloads for a replaced video", () => {
    assert.equal(
      areVideoSourcesLoadEquivalent(source, {
        ...source,
        src: "https://x.test/1.mpd?v=2",
      }),
      false,
    );
  });

  it("does not reload for a changed length or subtitle list alone", () => {
    const track = { src: "https://x.test/en.vtt", language: "en", label: "En" };
    const first = { ...source, metadata: { duration: 90 } };
    assert.equal(
      areVideoSourcesLoadEquivalent(first, {
        ...source,
        metadata: { duration: 91 },
        textTracks: [track],
      }),
      true,
    );
    assert.equal(areVideoSourcesLoadEquivalent(first, { ...source }), true);
  });

  it("still reloads when the rest of the metadata asks for it", () => {
    // The lesson player loads a stopped lesson again this way.
    assert.equal(
      areVideoSourcesLoadEquivalent(
        { ...source, metadata: { duration: 90 } },
        { ...source, metadata: { duration: 90, playerStops: 1 } },
      ),
      false,
    );
  });

  it("does not reload a playing video for a switch turned on or off meanwhile", () => {
    const off = {
      ...source,
      streaming: {
        bufferingGoal: 60,
        autoKeepsAllQualities: false,
        stepDownReachesScreen: false,
        loaderUntilPicture: false,
      },
    };
    const on = { ...source, streaming: { bufferingGoal: 60 } };
    assert.equal(areVideoSourcesLoadEquivalent(on, off), true);
    assert.equal(areVideoSourcesLoadEquivalent(off, on), true);
    assert.equal(
      areVideoSourcesLoadEquivalent(off, {
        ...source,
        streaming: { bufferingGoal: 30 },
      }),
      false,
    );
  });

  it("does not reload a playing video when asking a silent playlist again is turned off", () => {
    const on = { ...source, streaming: { bufferingGoal: 60 } };
    const off = {
      ...source,
      streaming: { bufferingGoal: 60, silentPlaylistAskedAgain: false },
    };
    assert.equal(areVideoSourcesLoadEquivalent(on, off), true);
    assert.equal(areVideoSourcesLoadEquivalent(off, on), true);
  });

  describe("with the playback token in the address", () => {
    const at = (
      token: string,
      rest = "r1/master.m3u8?v=1",
      id = "lesson-1",
    ) => ({
      id,
      src: `https://delivery.test/t/${token}/${rest}`,
    });
    const playing = at("pk_1.1797860344.folderA.viewer1.abc123");

    it("does not reload for a new token of the same video", () => {
      for (const token of [
        "pk_1.1797867544.folderA.viewer1.def456",
        // The session ended: a visitor's token names no viewer.
        "pk_2.1797867544.folderA.def456",
      ]) {
        assert.equal(areVideoSourcesLoadEquivalent(playing, at(token)), true);
      }
    });

    it("reloads for another video, folder, path, version or lesson", () => {
      const fresh = "pk_1.1797867544.folderA.viewer1.def456";
      for (const replaced of [
        at("pk_1.1797867544.folderB.viewer1.def456"),
        at(fresh, "r2/master.m3u8?v=1"),
        at(fresh, "r1/master.m3u8?v=2"),
        at(fresh, "r1/master.m3u8?v=1", "lesson-2"),
      ]) {
        assert.equal(areVideoSourcesLoadEquivalent(playing, replaced), false);
      }
    });
  });
});
