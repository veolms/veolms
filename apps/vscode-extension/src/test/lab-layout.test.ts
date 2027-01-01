import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { editorOutlineSchema } from "@veolms/contracts";

import {
  courseFolder,
  folderName,
  labLocations,
  lessonFolder,
} from "../lab-layout.ts";

const uuid = () => crypto.randomUUID();
const lab = (title: string, kind: string) => ({
  assignmentId: uuid(),
  title,
  kind,
  done: false,
});
const lesson = (slug: string, locked: boolean, labs: unknown[]) => ({
  id: uuid(),
  title: `Lesson ${slug}`,
  slug,
  locked,
  lockReason: locked ? "not_in_access" : null,
  done: false,
  hasNotes: false,
  quizAssignmentId: null,
  labs,
});

describe("folderName", () => {
  it("keeps a-z, 0-9 and dashes", () => {
    assert.equal(folderName("Double it!", "lab"), "double-it");
  });
  it("falls back for non-Latin, emoji and empty text", () => {
    assert.equal(folderName("日本語", "lab"), "lab");
    assert.equal(folderName("🔥", "lab"), "lab");
    assert.equal(folderName("", "lab"), "lab");
  });
  it("is at most 40 characters and never ends in a dash", () => {
    const name = folderName("word-".repeat(20), "x");
    assert.ok(name.length <= 40);
    assert.ok(!name.endsWith("-") && !name.startsWith("-"));
  });
});

describe("lessonFolder and courseFolder", () => {
  it("pads the number", () => {
    assert.equal(
      lessonFolder({ slug: "3", title: "Streams & Pipes" }),
      "03-streams-pipes",
    );
    assert.equal(lessonFolder({ slug: "12", title: "A" }), "12-a");
    assert.equal(lessonFolder({ slug: "105", title: "A" }), "105-a");
  });
  it("never lets a slug leave its folder", () => {
    assert.equal(lessonFolder({ slug: "../3", title: "A" }), "03-a");
  });
  it("prefers the slug, then the title", () => {
    assert.equal(courseFolder({ slug: "node-js", title: "Other" }), "node-js");
    assert.equal(courseFolder({ slug: "", title: "Node JS" }), "node-js");
    assert.equal(courseFolder({ slug: "", title: "日本" }), "course");
  });
});

describe("labLocations", () => {
  const outline = editorOutlineSchema.parse({
    course: { id: uuid(), title: "Node JS", slug: "node-js" },
    sections: [
      {
        id: uuid(),
        title: "S",
        lessons: [
          lesson("2", false, [
            lab("Double it", "function"),
            lab("Double it", "node"),
            lab("Page", "web"),
          ]),
          lesson("3", true, [lab("Locked", "function")]),
        ],
      },
    ],
  });

  it("lists function and node labs of unlocked lessons, repeats get -2", () => {
    const found = [...labLocations(outline).values()];
    assert.equal(found.length, 2);
    assert.deepEqual(found[0]!.segments, [
      "node-js",
      "02-lesson-2",
      "lab-double-it",
    ]);
    assert.deepEqual(found[1]!.segments, [
      "node-js",
      "02-lesson-2",
      "lab-double-it-2",
    ]);
  });

  it("a lesson with no labs field gives nothing", () => {
    const old = editorOutlineSchema.parse({
      course: outline.course,
      sections: [
        {
          id: uuid(),
          title: "S",
          lessons: [{ ...lesson("1", false, []), labs: undefined }],
        },
      ],
    });
    assert.equal(labLocations(old).size, 0);
  });
});
