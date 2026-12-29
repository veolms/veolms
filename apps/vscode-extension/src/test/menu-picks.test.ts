import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { EditorOutline } from "@veolms/contracts";

import { ApiError } from "../api.ts";
import { createMenuPicks } from "../menu-picks.ts";

const SITE = "https://learn.example.com";
const node = { id: "node", title: "Node.js", slug: "node" };
const js = { id: "js", title: "JavaScript", slug: "js" };

const lesson = (id: string, over: object = {}) => ({
  id,
  title: `Lesson ${id}`,
  slug: id,
  locked: false,
  hasNotes: false,
  ...over,
});
const lab = { assignmentId: "a", title: "Lab", kind: "function", done: false };
const outline = (...sections: [string, object[]][]) =>
  ({
    course: { id: "node", title: "Node.js", slug: "node" },
    sections: sections.map(([id, lessons]) => ({
      id,
      title: `Section ${id}`,
      lessons,
    })),
  }) as unknown as EditorOutline;

function picks(
  over: {
    courses?: object[];
    outline?: EditorOutline;
    signedIn?: boolean;
    choose?: number;
    error?: Error;
  } = {},
) {
  const asked: { title: string; labels: string[] }[] = [];
  const said: string[] = [];
  const made = createMenuPicks({
    site: () => SITE,
    who: async () => (over.signedIn === false ? undefined : "a"),
    courses: async () => {
      if (over.error) throw over.error;
      return (over.courses ?? [node]) as never;
    },
    outline: async () => over.outline ?? outline(),
    pick: async (items, title) => {
      asked.push({ title, labels: items.map((i) => i.label) });
      return items[over.choose ?? 0];
    },
    showInfo: (m) => void said.push(m),
    showError: (m) => void said.push(`error: ${m}`),
  });
  return { made, asked, said };
}

describe("asking which course, section or lesson", () => {
  it("does not ask when there is only one choice", async () => {
    const one = picks();
    assert.deepEqual(await one.made.course("Set up a course"), {
      site: SITE,
      courseId: "node",
    });
    assert.deepEqual(one.asked, []);
    const two = picks({ courses: [node, js], choose: 1 });
    assert.equal((await two.made.course("Set up a course"))!.courseId, "js");
    assert.deepEqual(two.asked, [
      { title: "Set up a course", labels: ["Node.js", "JavaScript"] },
    ]);
  });

  it("offers only the sections with something to download", async () => {
    const t = picks({
      choose: 1,
      outline: outline(
        ["s1", [lesson("1", { labs: [lab] })]],
        ["s2", [lesson("2")]],
        ["s3", [lesson("3", { hasNotes: true })]],
        ["s4", [lesson("4", { hasNotes: true, locked: true })]],
      ),
    });
    assert.deepEqual(await t.made.section(), {
      site: SITE,
      courseId: "node",
      sectionId: "s3",
    });
    assert.deepEqual(t.asked, [
      {
        title: "Download for offline",
        labels: ["Section s1", "Section s3"],
      },
    ]);
  });

  it("offers only the open lessons with notes", async () => {
    const t = picks({
      choose: 1,
      outline: outline([
        "s1",
        [
          lesson("1", { hasNotes: true }),
          lesson("2"),
          lesson("3", { hasNotes: true, locked: true }),
          lesson("4", { hasNotes: true }),
        ],
      ]),
    });
    assert.deepEqual(await t.made.notes(), {
      site: SITE,
      courseId: "node",
      lessonId: "4",
      kind: "notes",
    });
    assert.deepEqual(t.asked[0]!.labels, ["Lesson 1", "Lesson 4"]);
  });

  it("says why there is nothing to choose", async () => {
    for (const [over, run, words] of [
      [{ signedIn: false }, "course", "Sign in first."],
      [{ courses: [] }, "course", "No courses yet. Find one on the website."],
      [{}, "section", "This course has no labs or notes to download."],
      [{}, "notes", "This course has no notes yet."],
      [
        { error: new ApiError(0, "offline") },
        "course",
        "error: Could not load. Check your connection and try again.",
      ],
    ] as const) {
      const t = picks(over as never);
      const got = await (run === "course"
        ? t.made.course("Set up a course")
        : t.made[run]());
      assert.equal(got, undefined);
      assert.equal(t.said.length, 1);
      if (words.startsWith("error:"))
        assert.match(t.said[0]!, /^error: Could not load\. Check your/);
      else assert.equal(t.said[0], words);
    }
  });
});
