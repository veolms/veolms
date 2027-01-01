/// <reference types="node" />
/**
 * A lesson published again plays from a new folder: which of the folders
 * kept on the device were its old ones.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { replacedFolders } from "../hls-inline-manifest";

const OLD = "https://cdn.test/protected/transcoded/one/";
const NEW = "https://cdn.test/protected/transcoded/two/";
const OTHER = "https://cdn.test/protected/transcoded/three/";
/** When the server was asked where the lesson's video is. */
const ASKED = 100;

describe("replacedFolders", () => {
  it("names nothing while the lesson stays in its folder", () => {
    assert.deepEqual(
      replacedFolders(
        [{ lessonKey: OLD, lessonId: "a", usedAt: 1 }],
        "a",
        OLD,
        ASKED,
      ),
      [],
    );
  });

  it("names every earlier folder once the lesson is in a new one", () => {
    assert.deepEqual(
      replacedFolders(
        [
          { lessonKey: OLD, lessonId: "a", usedAt: 1 },
          { lessonKey: OTHER, lessonId: "a", usedAt: 1 },
          { lessonKey: NEW, lessonId: "a", usedAt: 1 },
        ],
        "a",
        NEW,
        ASKED,
      ),
      [OLD, OTHER],
    );
  });

  it("leaves other lessons' folders, and those of no known lesson", () => {
    assert.deepEqual(
      replacedFolders(
        [
          { lessonKey: OLD, lessonId: "b", usedAt: 1 },
          { lessonKey: OTHER, usedAt: 1 },
        ],
        "a",
        NEW,
        ASKED,
      ),
      [],
    );
  });

  it("takes one video kept for two viewers as one folder", () => {
    const kept = [
      {
        lessonKey: "https://delivery.test/t/one.ann/",
        lessonId: "a",
        usedAt: 1,
      },
      { lessonKey: "https://delivery.test/t/one/", lessonId: "a", usedAt: 1 },
    ];
    assert.deepEqual(
      replacedFolders(kept, "a", "https://delivery.test/t/one.bob/", ASKED),
      [],
    );
    assert.deepEqual(
      replacedFolders(kept, "a", "https://delivery.test/t/two.bob/", ASKED),
      kept.map((folder) => folder.lessonKey),
    );
  });

  it("leaves the new folder to a page that wakes with the old answer", () => {
    // Asked, asleep; meanwhile published again and watched in another tab.
    const kept = [
      { lessonKey: OLD, lessonId: "a", usedAt: ASKED + 1 },
      { lessonKey: NEW, lessonId: "a", usedAt: ASKED + 50 },
    ];
    assert.deepEqual(replacedFolders(kept, "a", OLD, ASKED), []);
  });

  it("leaves the new folder to an answer fetched ahead and used later", () => {
    // The old folder is played only now, after the new one was elsewhere.
    const kept = [
      { lessonKey: NEW, lessonId: "a", usedAt: ASKED + 50 },
      { lessonKey: OLD, lessonId: "a", usedAt: ASKED + 90 },
      { lessonKey: OTHER, lessonId: "a", usedAt: ASKED - 1 },
    ];
    assert.deepEqual(replacedFolders(kept, "a", OLD, ASKED), [OTHER]);
  });
});
