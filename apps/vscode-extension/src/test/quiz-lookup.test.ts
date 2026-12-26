import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { quizLookup } from "../quiz-lookup.ts";

const offline = async (): Promise<undefined> => {
  throw new Error("offline");
};
const lesson = (quizAssignmentId: string | null) => async () => ({
  quizAssignmentId,
});

describe("which quiz a lesson link or row opens", () => {
  it("says the quiz could not be opened when the course cannot be read", async () => {
    assert.deepEqual(await quizLookup(offline), {
      say: "The quiz could not be opened. Check your internet connection and try again.",
    });
  });

  it("says the lesson has no quiz only when the course says so", async () => {
    for (const find of [lesson(null), async () => undefined])
      assert.deepEqual(await quizLookup(find), {
        say: "This lesson has no quiz.",
      });
  });

  it("takes the quiz the course names for a link", async () => {
    assert.deepEqual(await quizLookup(lesson("from-course")), {
      id: "from-course",
    });
  });

  it("keeps the quiz the row already knows, read or not", async () => {
    for (const find of [offline, lesson(null), lesson("other")])
      assert.deepEqual(await quizLookup(find, "from-row"), { id: "from-row" });
  });

  it("reads the lesson even then: the lock and the title come from it", async () => {
    let reads = 0;
    await quizLookup(async () => void reads++, "from-row");
    assert.equal(reads, 1);
  });
});
