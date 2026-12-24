import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createFollow } from "../follow.ts";

const settle = () => new Promise((r) => setImmediate(r));

function setup() {
  const revealed: string[] = [];
  const keyboard: boolean[] = [];
  const logged: string[] = [];
  const state = {
    visible: true,
    last: "one" as string | undefined,
    fail: false,
  };
  const follow = createFollow<string>({
    visible: () => state.visible,
    find: async () => state.last,
    reveal: async (node, withKeyboard) => {
      if (state.fail) throw new Error("gone");
      revealed.push(node);
      keyboard.push(withKeyboard);
    },
    log: (line) => void logged.push(line),
  });
  return { follow, state, revealed, keyboard, logged };
}

describe("following the learner in the course list", () => {
  it("reveals the opened row while the view is on screen", async () => {
    const t = setup();
    t.follow.show();
    await settle();
    assert.deepEqual(t.revealed, ["one"]);
  });

  it("waits for a hidden view, then reveals the latest item once", async () => {
    const t = setup();
    t.state.visible = false;
    t.follow.show();
    t.state.last = "two";
    t.follow.show();
    t.follow.visibilityChanged();
    await settle();
    assert.deepEqual(t.revealed, []);
    t.state.visible = true;
    t.follow.visibilityChanged();
    await settle();
    t.follow.visibilityChanged();
    await settle();
    assert.deepEqual(t.revealed, ["two"]);
  });

  it("moves the keyboard only when the learner asked for the list", async () => {
    const t = setup();
    t.follow.show();
    await settle();
    t.follow.show(true);
    await settle();
    // The command can end before the view says it is on screen.
    t.state.visible = false;
    t.follow.show(true);
    t.state.visible = true;
    t.follow.visibilityChanged();
    await settle();
    t.follow.show();
    await settle();
    assert.deepEqual(t.keyboard, [false, true, true, false]);
  });

  it("does nothing when the view is shown and nothing was waiting", async () => {
    const t = setup();
    t.follow.visibilityChanged();
    await settle();
    assert.deepEqual(t.revealed, []);
  });

  it("waits again when the view is hidden while the row is looked for", async () => {
    const t = setup();
    t.follow.show();
    t.state.visible = false;
    await settle();
    assert.deepEqual(t.revealed, []);
    t.state.visible = true;
    t.follow.visibilityChanged();
    await settle();
    assert.deepEqual(t.revealed, ["one"]);
  });

  it("reveals nothing when there is no row, and only logs a failure", async () => {
    const t = setup();
    t.state.last = undefined;
    t.follow.show();
    await settle();
    t.state.last = "one";
    t.state.fail = true;
    t.follow.show();
    await settle();
    assert.deepEqual(t.revealed, []);
    assert.equal(t.logged.length, 1);
    assert.match(t.logged[0]!, /gone/);
  });
});
