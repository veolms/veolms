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

describe("replacedFolders", () => {
  it("names nothing while the lesson stays in its folder", () => {
    assert.deepEqual(
      replacedFolders([{ lessonKey: OLD, lessonId: "a" }], "a", OLD),
      [],
    );
  });

  it("names every earlier folder once the lesson is in a new one", () => {
    assert.deepEqual(
      replacedFolders(
        [
          { lessonKey: OLD, lessonId: "a" },
          { lessonKey: OTHER, lessonId: "a" },
          { lessonKey: NEW, lessonId: "a" },
        ],
        "a",
        NEW,
      ),
      [OLD, OTHER],
    );
  });

  it("leaves other lessons' folders, and those of no known lesson", () => {
    assert.deepEqual(
      replacedFolders(
        [{ lessonKey: OLD, lessonId: "b" }, { lessonKey: OTHER }],
        "a",
        NEW,
      ),
      [],
    );
  });

  it("takes one video kept for two viewers as one folder", () => {
    const kept = [
      { lessonKey: "https://delivery.test/t/one.ann/", lessonId: "a" },
      { lessonKey: "https://delivery.test/t/one/", lessonId: "a" },
    ];
    assert.deepEqual(
      replacedFolders(kept, "a", "https://delivery.test/t/one.bob/"),
      [],
    );
    assert.deepEqual(
      replacedFolders(kept, "a", "https://delivery.test/t/two.bob/"),
      kept.map((folder) => folder.lessonKey),
    );
  });
});
