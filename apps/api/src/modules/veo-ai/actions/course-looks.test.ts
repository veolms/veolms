import assert from "node:assert/strict";
import test from "node:test";
import type { LookContext } from "./action.ts";
import { withFileNames } from "./course-looks.ts";

const VIDEO = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const FOREIGN = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e12";

await test("every file of a course has its name, also inside its lessons", async () => {
  const context = {
    actor: { id: "me" },
    services: {
      fileName: (_course: string, media: string) =>
        Promise.resolve(media === VIDEO ? "timers.mp4" : undefined),
    },
  } as unknown as LookContext;
  assert.deepEqual(
    await withFileNames(context, "course", {
      title: "Node",
      thumbnailMediaId: null,
      sections: [
        {
          lessons: [
            {
              mediaId: VIDEO,
              files: [{ title: "Notes", mediaAssetId: FOREIGN }],
              // Not one of our files: only shown, never looked up.
              contents: [{ body: { mediaId: "abc" } }],
            },
          ],
        },
      ],
    }),
    {
      title: "Node",
      thumbnailMediaId: null,
      sections: [
        {
          lessons: [
            {
              mediaId: `timers.mp4 (${VIDEO})`,
              files: [
                {
                  title: "Notes",
                  mediaAssetId: `a file somebody else sent (${FOREIGN})`,
                },
              ],
              contents: [{ body: { mediaId: "abc" } }],
            },
          ],
        },
      ],
    },
  );
});
