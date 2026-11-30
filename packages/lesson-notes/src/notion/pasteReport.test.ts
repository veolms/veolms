import assert from "node:assert/strict";
import { test } from "node:test";
import { notionPasteReport } from "./pasteReport.ts";

test("the paste report says what arrived in plain words", () => {
  assert.equal(
    notionPasteReport({
      blockCount: 84,
      picturesAdded: 17,
      picturesFailed: 1,
      lost: [{ kind: "sub-page", count: 1 }],
    }),
    "Pasted 84 blocks. 17 pictures added. 1 picture could not be fetched. 1 block could not be read: a sub-page.",
  );
  assert.equal(
    notionPasteReport({
      blockCount: 1,
      picturesAdded: 0,
      picturesFailed: 0,
      lost: [],
    }),
    "Pasted 1 block.",
  );
  assert.equal(
    notionPasteReport({
      blockCount: 5,
      picturesAdded: 1,
      picturesFailed: 3,
      lost: [
        { kind: "database", count: 2 },
        { kind: "missing block", count: 1 },
      ],
    }),
    "Pasted 5 blocks. 1 picture added. 3 pictures could not be fetched. 3 blocks could not be read: 2 × database, a missing block.",
  );
});
