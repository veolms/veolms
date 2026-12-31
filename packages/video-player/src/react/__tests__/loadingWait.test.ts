/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  handOverLoaderWait,
  loaderDelayLeft,
  loaderWaitStart,
} from "../loadingWait";

describe("the loader's wait", () => {
  it("is due half a second after it began", () => {
    assert.equal(loaderDelayLeft(1_000, 500, 1_000), 500);
    assert.equal(loaderDelayLeft(1_000, 500, 1_200), 300);
    assert.equal(loaderDelayLeft(1_000, 500, 2_000), 0);
  });

  it("is counted from its start by the loader that takes it over", () => {
    handOverLoaderWait(1_000, 1_400);
    assert.equal(loaderWaitStart(1_450), 1_000);
    assert.equal(loaderDelayLeft(loaderWaitStart(1_450), 500, 1_450), 50);
  });

  it("starts afresh once the last loader has been gone a moment", () => {
    handOverLoaderWait(1_000, 1_400);
    assert.equal(loaderWaitStart(5_000), 5_000);
  });
});
