import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ask,
  damagedSent,
  noDamage,
  pieceFate,
} from "../../apps/web/tests/player-gate/support/lesson-proxy.ts";

const asked = (query: string) => new URLSearchParams(query);

describe("the local lesson's proxy: damaged pieces", () => {
  it("then=hold keeps back the piece before the damaged one too", () => {
    // Played into the damage, the reload starts in that piece.
    const rules = noDamage();
    ask(rules, asked("pieces=1&at=57&hold=1&then=hold"));
    assert.equal(pieceFate(rules, 14), "serve");
    ask(rules, asked("hold=0"));
    damagedSent(rules);
    assert.equal(pieceFate(rules, 13), "serve");
    assert.equal(pieceFate(rules, 14), "hold");
    assert.equal(pieceFate(rules, 15), "hold");
  });

  it("keeps the pieces at the place back, then sends one damaged", () => {
    const rules = noDamage();
    assert.equal(ask(rules, asked("pieces=1&at=61&hold=1")), false);
    // 61 s is in piece 16 (pieces of 4 s, counted from 1).
    assert.equal(pieceFate(rules, 15), "serve");
    assert.equal(pieceFate(rules, 16), "hold");
    // Sound, init files and the manifest are no pieces of picture.
    assert.equal(pieceFate(rules, Number.NaN), "serve");
    assert.equal(ask(rules, asked("hold=0")), true);
    assert.equal(pieceFate(rules, 16), "damage");
    damagedSent(rules);
    assert.equal(rules.served, 1);
    // The reload gets the good piece.
    assert.equal(pieceFate(rules, 16), "serve");
  });

  it("counts the damaged pieces of each case by itself", () => {
    const rules = noDamage();
    ask(rules, asked("pieces=1&at=57"));
    damagedSent(rules);
    ask(rules, asked(""));
    assert.equal(rules.served, 1);
    ask(rules, asked("pieces=1&at=57&hold=1"));
    assert.equal(rules.served, 0);
  });

  it("keeps the reload open after the damaged piece until it is told to let go", () => {
    const rules = noDamage();
    ask(rules, asked("pieces=1&at=61&hold=1&then=hold"));
    ask(rules, asked("hold=0"));
    assert.equal(pieceFate(rules, 16), "damage");
    damagedSent(rules);
    assert.equal(pieceFate(rules, 16), "hold");
    assert.equal(pieceFate(rules, 17), "hold");
    // The next lesson plays from its start; the sound is never kept.
    assert.equal(pieceFate(rules, 1), "serve");
    assert.equal(pieceFate(rules, Number.NaN), "serve");
    // Asking how many went out damaged lets nothing go.
    assert.equal(ask(rules, asked("")), false);
    assert.equal(pieceFate(rules, 16), "hold");
    assert.equal(ask(rules, asked("hold=0")), true);
    assert.equal(pieceFate(rules, 16), "serve");
  });

  it("refuses everything once access is lost, but the piece still to damage", () => {
    const rules = noDamage();
    ask(rules, asked("pieces=1&at=61&hold=1"));
    assert.equal(ask(rules, asked("refuse=1&hold=0")), true);
    assert.equal(pieceFate(rules, 16), "damage");
    damagedSent(rules);
    assert.equal(pieceFate(rules, 16), "refuse");
    assert.equal(pieceFate(rules, 1), "refuse");
    assert.equal(pieceFate(rules, Number.NaN), "refuse");
    ask(rules, asked("refuse=0"));
    assert.equal(pieceFate(rules, 16), "serve");
    // The next case's first question ends a refusal that was left on.
    ask(rules, asked("refuse=1"));
    ask(rules, asked("pieces=1&at=61&hold=1"));
    assert.equal(pieceFate(rules, 1), "serve");
  });

  it("loses access only once the damaged piece is out, when asked so", () => {
    const rules = noDamage();
    ask(rules, asked("pieces=1&at=61&hold=1"));
    ask(rules, asked("refuse=after&hold=0"));
    // The piece before the damaged one is asked for late: still served.
    assert.equal(pieceFate(rules, 15), "serve");
    assert.equal(pieceFate(rules, Number.NaN), "serve");
    assert.equal(pieceFate(rules, 16), "damage");
    damagedSent(rules);
    assert.equal(pieceFate(rules, 15), "refuse");
    assert.equal(pieceFate(rules, 16), "refuse");
    ask(rules, asked("refuse=0"));
    assert.equal(pieceFate(rules, 16), "serve");
  });

  it("starts afresh with the next case's question", () => {
    const rules = noDamage();
    ask(rules, asked("pieces=1&at=61&hold=1&then=hold"));
    ask(rules, asked("hold=0"));
    damagedSent(rules);
    ask(rules, asked("pieces=2&at=0&hold=1"));
    assert.equal(pieceFate(rules, 1), "hold");
    ask(rules, asked("hold=0"));
    damagedSent(rules);
    damagedSent(rules);
    assert.equal(pieceFate(rules, 3), "serve");
  });
});
