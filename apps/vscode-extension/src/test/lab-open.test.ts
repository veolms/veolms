import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createLabOpening } from "../lab-open.ts";

const settle = () => new Promise((r) => setTimeout(r, 5));

/** One opener, and what happened in order. */
function setup(waitMs = 1000) {
  const seen: string[] = [];
  const open = createLabOpening({
    mark: (id) => {
      seen.push(`mark ${id}`);
      return () => seen.push(`unmark ${id}`);
    },
    waitMs,
  });
  /** Opens a lab whose files and task arrive when told. */
  const lab = (id: string) => {
    let files!: (folder: string | undefined) => void;
    let lost!: (error: Error) => void;
    let rest!: () => void;
    const over = open<string>(id, {
      files: () =>
        new Promise((ok, no) => {
          files = ok;
          lost = no;
        }),
      rest: () => new Promise<void>((ok) => (rest = ok)),
      show: async (folder) => void seen.push(`show ${folder}`),
      failed: (error) => seen.push(`failed ${(error as Error).message}`),
    });
    return { files, lost, rest, over };
  };
  return { open, lab, seen };
}

describe("opening a lab", () => {
  it("shows it once, when its files and its task are both here", async () => {
    const { lab, seen } = setup();
    const a = lab("a");
    a.files("a");
    await settle();
    assert.deepEqual(seen, ["mark a"]);
    a.rest();
    await a.over;
    assert.deepEqual(seen, ["mark a", "show a", "unmark a"]);
  });

  it("does not wait for ever for a task that is slow, or that fails", async () => {
    const slow = setup(10);
    const a = slow.lab("a");
    a.files("a");
    await a.over;
    assert.ok(slow.seen.includes("show a"));

    const { open, seen } = setup();
    await open("b", {
      files: async () => "b",
      rest: () => Promise.reject(new Error("no task")),
      show: async (folder) => void seen.push(`show ${folder}`),
      failed: () => seen.push("failed"),
    });
    assert.deepEqual(seen, ["mark b", "show b", "unmark b"]);
  });

  it("of two quick presses only the last lab opens, whichever is here first", async () => {
    const { lab, seen } = setup();
    const a = lab("a");
    const b = lab("b");
    b.files("b");
    b.rest();
    await b.over;
    a.files("a");
    a.rest();
    await a.over;
    assert.deepEqual(
      seen.filter((s) => s.startsWith("show")),
      ["show b"],
    );
  });

  it("tells a lab that is about to be shown when another was pressed", async () => {
    const { open, lab, seen } = setup();
    let go!: () => void;
    const a = open<string>("a", {
      files: async () => "a",
      rest: async () => {},
      show: async (_folder, latest) => {
        assert.equal(latest(), true);
        await new Promise<void>((ok) => (go = ok));
        seen.push(`latest ${latest()}`);
      },
      failed: () => {},
    });
    await settle();
    lab("b");
    go();
    await a;
    assert.ok(seen.includes("latest false"));
  });

  it("says why a lab could not be opened, unless the learner went on to another", async () => {
    const { lab, seen } = setup();
    const a = lab("a");
    const b = lab("b");
    a.lost(new Error("a"));
    b.lost(new Error("b"));
    await Promise.all([a.over, b.over]);
    assert.deepEqual(
      seen.filter((s) => s.startsWith("failed")),
      ["failed b"],
    );
    assert.ok(seen.includes("unmark b"));
  });

  it("opens nothing when there is no folder for it", async () => {
    const { lab, seen } = setup();
    const a = lab("a");
    a.files(undefined);
    await a.over;
    assert.deepEqual(seen, ["mark a", "unmark a"]);
  });
});
