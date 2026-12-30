/// <reference types="node" />
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import {
  shouldIgnorePlayerShortcut,
  trackPointerPressedButtons,
} from "../guards";

/** An element without a parent, matched by the simple selectors it is given. */
class FakeElement extends EventTarget {
  private readonly selectors: string[];
  constructor(selectors: string[]) {
    super();
    this.selectors = selectors;
  }
  matches(list: string) {
    return list
      .split(",")
      .some((selector) => this.selectors.includes(selector.trim()));
  }
  closest(list: string) {
    return this.matches(list) ? this : null;
  }
}

const space = (target: FakeElement) =>
  ({ code: "Space", target }) as unknown as KeyboardEvent;

describe("who answers Space", () => {
  const realElement = globalThis.Element;
  before(() => {
    globalThis.Element = FakeElement as unknown as typeof Element;
  });
  after(() => {
    globalThis.Element = realElement;
  });

  const link = new FakeElement(["a[href]"]);
  const row = new FakeElement(["a[href]", "[data-space-activates]"]);

  it("a link that answers Space keeps it from the video when reached by keyboard", () => {
    assert.equal(shouldIgnorePlayerShortcut(space(row), null), true);
  });

  it("any other link leaves Space to the video", () => {
    assert.equal(shouldIgnorePlayerShortcut(space(link), null), false);
  });

  it("after a mouse press on such a link Space goes to the video", () => {
    const page = new EventTarget();
    const stop = trackPointerPressedButtons(page as unknown as Document);
    const press = new Event("pointerdown");
    Object.defineProperty(press, "target", { value: row });
    page.dispatchEvent(press);
    assert.equal(shouldIgnorePlayerShortcut(space(row), null), false);
    stop();
  });
});
