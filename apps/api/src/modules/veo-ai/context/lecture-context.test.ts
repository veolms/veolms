import assert from "node:assert/strict";
import { test } from "node:test";
import { Readable } from "node:stream";
import {
  buildLectureContext,
  vttToText,
  type LectureContextDeps,
} from "./lecture-context.ts";

await test("vttToText keeps speech once and drops timings and tags", () => {
  const vtt =
    "WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\n<v Teacher>Hello &amp; welcome</v>\n\n" +
    "2\n00:00:02.000 --> 00:00:03.000\nHello &amp; welcome\n\n" +
    "3\n00:00:03.000 --> 00:00:04.000\nto Node.js";
  assert.equal(vttToText(vtt), "Hello & welcome to Node.js");
});

await test("the last words of a long lecture are in what the AI reads", async () => {
  const time = (seconds: number) =>
    new Date(seconds * 1000).toISOString().slice(11, 23);
  const vtt = `WEBVTT\n\n${Array.from(
    { length: 1200 },
    (_, index) =>
      `${time(index * 5)} --> ${time(index * 5 + 5)}\nSentence ${index} about timers and the event loop.`,
  ).join("\n\n")}`;
  const query = {
    select: () => query,
    where: () => query,
    execute: async () => [{ language: "en", storage_key: "a.vtt" }],
  };
  const context = await buildLectureContext(
    {
      database: { selectFrom: () => query },
      storage: { getObject: async () => ({ body: Readable.from([vtt]) }) },
      courseService: {
        findCourseById: async () => ({ id: "c", title: "Node" }),
        getCourseContent: async () => ({
          sections: [{ id: "s", title: "Basics", position: 1 }],
          lessons: [
            {
              id: "l",
              title: "Timers",
              section_id: "s",
              position: 1,
              content_type: "video",
              content_media_id: "m",
            },
          ],
        }),
        getLessonDescription: async () => ({ description: "" }),
      },
    } as unknown as LectureContextDeps,
    { id: "u", roles: [] },
    "c",
    "l",
  );
  assert.match(context.text, /\[1:39:00\] .*Sentence 1199 about timers/u);
  assert.equal(context.hasTranscript, true);
  assert.equal(context.transcript.length, 1200);
});
