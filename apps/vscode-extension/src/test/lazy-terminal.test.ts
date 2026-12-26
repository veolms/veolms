import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CheckTerminal } from "../check-terminal.ts";
import { createLazyTerminal } from "../lazy-terminal.ts";

describe("lazy terminal", () => {
  it("clears when output starts for another lab, keeps history for the same lab", () => {
    let clears = 0;
    const t = createLazyTerminal(
      () =>
        ({
          show() {},
          clear: () => void clears++,
          write() {},
          dispose() {},
        }) as unknown as CheckTerminal,
    );
    t.show(); // makes the terminal
    t.begin?.("/w/a");
    t.begin?.("/w/a");
    assert.equal(clears, 0);
    t.begin?.("/w/b");
    assert.equal(clears, 1);
    t.begin?.("/w/b");
    assert.equal(clears, 1);
  });
});
