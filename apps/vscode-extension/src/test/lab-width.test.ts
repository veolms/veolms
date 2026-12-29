import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import {
  createLabWidth,
  createShowStrip,
  stepsBack,
  widenSteps,
} from "../lab-width.ts";

const small = { width: 290, windowWidth: 1452 };

function memento() {
  const kept = new Map<string, unknown>();
  return {
    kept,
    get: <T>(k: string) => kept.get(k) as T | undefined,
    update: async (k: string, v: unknown) => void kept.set(k, v),
  };
}

function setup(state = memento(), fail?: string, zoom = 0) {
  const ran: string[] = [];
  const logged: string[] = [];
  const width = createLabWidth({
    state,
    zoom: () => zoom,
    run: async (command, ...args) => {
      ran.push([command, ...args].join(" "));
      if (command === fail) throw new Error("nope");
    },
    log: (line) => void logged.push(line),
  });
  return { width, ran, logged, state };
}

const SIZE = "workbench.action.increaseViewSize";

describe("how far the lab panel is widened", () => {
  it("goes to 640px or 44% of the window, in 60px presses", () => {
    assert.equal(widenSteps(290, 1452), 6);
    assert.equal(widenSteps(290, 1000), 3);
    assert.equal(widenSteps(650, 1452), 0);
  });

  it("presses nothing for a width that cannot be real", () => {
    assert.equal(widenSteps(20, 1452), 0);
    assert.equal(widenSteps(290, 290), 0);
  });
});

describe("widening the lab panel", () => {
  it("shows the small view, presses, and hides it", async () => {
    const t = setup();
    await t.width.widen(small);
    assert.deepEqual(t.ran, [
      "setContext veolms.makingRoom true",
      "veolms.room.focus",
      ...Array(6).fill(SIZE),
      "setContext veolms.makingRoom false",
    ]);
  });

  it("allows for a zoomed window, whose own width does not shrink", async () => {
    const t = setup(memento(), undefined, 2);
    await t.width.widen(small);
    assert.equal(t.ran.filter((c) => c === SIZE).length, 3);
  });

  it("does it once, also after a reload", async () => {
    const t = setup();
    await t.width.widen(small);
    const ran = t.ran.length;
    await t.width.widen(small);
    assert.equal(t.ran.length, ran);
    const again = setup(t.state);
    await again.width.widen(small);
    assert.deepEqual(again.ran, []);
  });

  it("waits for a real size before it counts as done", async () => {
    const t = setup();
    await t.width.widen(undefined);
    await t.width.widen({ width: 20, windowWidth: 1452 });
    assert.deepEqual(t.ran, []);
    assert.equal(t.state.kept.size, 0);
  });

  it("a window too small to widen in does not count as done", async () => {
    const t = setup();
    await t.width.widen({ width: 290, windowWidth: 683 });
    assert.deepEqual(t.ran, []);
    assert.equal(t.state.kept.size, 0);
    await t.width.widen(small);
    assert.equal(t.ran.filter((c) => c === SIZE).length, 6);
  });

  it("when a command fails, hides the small view, throws nothing and never tries again", async () => {
    const t = setup(memento(), SIZE);
    await t.width.widen(small);
    assert.equal(t.ran.at(-1), "setContext veolms.makingRoom false");
    assert.equal(t.logged.length, 1);
    const again = setup(t.state);
    await again.width.widen(small);
    assert.deepEqual(again.ran, []);
  });
});

describe("how narrow a bar can be left", () => {
  it("holds the list at 260px and the lab at 420px, in whole presses", () => {
    assert.equal(stepsBack("labs", { width: 170, windowWidth: 1452 }), 2);
    assert.equal(stepsBack("lab", { width: 170, windowWidth: 1452 }), 5);
    // Half a press short or less: a press would leave it wider than before the drag.
    assert.equal(stepsBack("labs", { width: 260, windowWidth: 1452 }), 1);
    assert.equal(stepsBack("labs", { width: 261, windowWidth: 1452 }), 0);
    assert.equal(stepsBack("lab", { width: 420, windowWidth: 1452 }), 1);
    assert.equal(stepsBack("lab", { width: 421, windowWidth: 1452 }), 0);
  });

  it("asks less of a small window and nothing of a very small one", () => {
    assert.equal(stepsBack("lab", { width: 360, windowWidth: 1024 }), 0);
    assert.equal(stepsBack("lab", { width: 170, windowWidth: 900 }), 2);
    assert.equal(stepsBack("labs", { width: 190, windowWidth: 900 }), 0);
    assert.equal(stepsBack("lab", { width: 170, windowWidth: 850 }), 0);
  });

  it("both widened bars leave the 220px VS Code keeps for the code, so neither shrinks the other", () => {
    for (let windowWidth = 870; windowWidth <= 2600; windowWidth++) {
      let left = windowWidth - 48; // the icons on the far left
      for (const bar of ["labs", "lab"] as const) {
        let widest = 0;
        for (let width = 170; width < 430; width++) {
          const steps = stepsBack(bar, { width, windowWidth });
          if (steps) widest = Math.max(widest, width + 60 * steps);
        }
        left -= widest;
      }
      assert.ok(left >= 220, `${windowWidth}: ${left}`);
    }
  });

  const wide = 1452;
  const on = () => true;
  const back = (view: string, shows: string, presses: number) => [
    `setContext veolms.${shows} true`,
    `veolms.${view}.focus`,
    ...Array(presses).fill(SIZE),
    `setContext veolms.${shows} false`,
    "workbench.action.focusActiveEditorGroup",
  ];

  it("waits until the edge is let go, then widens that bar and gives the keyboard back", async () => {
    const t = setup();
    for (const width of [300, 235, 170])
      t.width.keep("labs", { width, windowWidth: wide }, on);
    assert.deepEqual(t.ran, []);
    await sleep(300);
    assert.deepEqual(t.ran, back("listRoom", "makingListRoom", 2));
  });

  it("two narrow bars are widened one after the other", async () => {
    const t = setup();
    t.width.keep("labs", { width: 170, windowWidth: wide }, on);
    t.width.keep("lab", { width: 300, windowWidth: wide }, on);
    await sleep(600);
    assert.deepEqual(t.ran, [
      ...back("listRoom", "makingListRoom", 2),
      ...back("room", "makingRoom", 3),
    ]);
  });

  it("a narrow bar that has to wait for the other one still gets its turn", async () => {
    const ran: string[] = [];
    const width = createLabWidth({
      state: memento(),
      zoom: () => 0,
      log: (line) => assert.fail(line),
      run: async (command) => {
        ran.push(command);
        await sleep(command === SIZE ? 150 : 0);
      },
    });
    width.keep("labs", { width: 170, windowWidth: wide }, on);
    await sleep(100);
    width.keep("lab", { width: 300, windowWidth: wide }, on);
    await sleep(1400);
    assert.equal(ran.filter((c) => c === SIZE).length, 5);
    assert.ok(ran.includes("veolms.room.focus"));
  });

  it("a bar that was closed stays closed", async () => {
    const t = setup();
    t.width.keep("lab", { width: 170, windowWidth: wide }, () => false);
    await sleep(300);
    assert.deepEqual(t.ran, []);
  });

  it("asks once when nothing gets wider, and again once the bar has moved", async () => {
    const t = setup();
    const narrow = { width: 170, windowWidth: wide };
    t.width.keep("labs", narrow, on);
    await sleep(300);
    const once = t.ran.length;
    t.width.keep("labs", narrow, on);
    await sleep(300);
    assert.equal(t.ran.length, once);
    // Wider for a moment, and put back by a drag of the other bar.
    t.width.keep("labs", { width: 230, windowWidth: wide }, on);
    t.width.keep("labs", narrow, on);
    await sleep(300);
    assert.equal(t.ran.length, 2 * once);
  });

  it("gives the keyboard back to the panel when the learner was typing there", async () => {
    const t = setup();
    const lab = { width: 440, windowWidth: wide, keyboard: true };
    t.width.keep("lab", lab, on);
    t.width.keep("labs", { width: 170, windowWidth: wide }, on);
    await sleep(300);
    assert.equal(t.ran.at(-1), "veolms.strip.focus");
  });

  it("a bar that was refused the room is widened once a column of code closes", async () => {
    const t = setup();
    const pressed = () => t.ran.filter((c) => c === SIZE).length;
    t.width.roomier(); // nothing on screen yet
    t.width.keep("labs", { width: 170, windowWidth: wide }, on);
    t.width.keep("lab", { width: 440, windowWidth: wide }, () => false);
    await sleep(300);
    assert.equal(pressed(), 2);
    t.width.roomier();
    await sleep(300);
    assert.equal(pressed(), 4);
  });

  it("a lab panel that was closed while typing there stays closed", async () => {
    const t = setup();
    let open = true;
    const lab = { width: 440, windowWidth: wide, keyboard: true };
    t.width.keep("lab", lab, () => open);
    open = false;
    t.width.keep("labs", { width: 170, windowWidth: wide }, on);
    await sleep(300);
    assert.equal(t.ran.at(-1), "workbench.action.focusActiveEditorGroup");
  });

  it("two bars with no room for both do not go on taking it from each other", async () => {
    // The code is at its smallest: what a press adds to one bar, it takes from the other.
    type Px = { labs: number; lab: number };
    const crowded = async (
      px: Px,
      windowWidth: number,
      order: ("labs" | "lab")[],
    ) => {
      let on: "labs" | "lab" = "labs";
      let presses = 0;
      const tell = (bar: "labs" | "lab") =>
        width.keep(bar, { width: px[bar], windowWidth }, () => true);
      const width = createLabWidth({
        state: memento(),
        zoom: () => 0,
        log: (line) => assert.fail(line),
        run: async (command) => {
          if (command === "veolms.listRoom.focus") on = "labs";
          if (command === "veolms.room.focus") on = "lab";
          if (command !== SIZE) return;
          presses++;
          const other = on === "labs" ? "lab" : "labs";
          const room = Math.min(60, px[other] - 170);
          px[on] += room;
          px[other] -= room;
          // The pages say so a moment later.
          setTimeout(() => order.forEach(tell), 20);
        },
      });
      order.forEach(tell);
      await sleep(3500);
      const then = presses;
      const what = `${JSON.stringify(px)} ${windowWidth} ${order}: ${presses}`;
      assert.ok(presses > 0 && presses <= 12, what);
      // A click into the panel says the same size again: no drag, so no press.
      order.forEach(tell);
      await sleep(700);
      assert.equal(presses, then, what);
    };
    await Promise.all(
      (
        [
          [{ labs: 260, lab: 270 }, 1024],
          [{ labs: 170, lab: 250 }, 1024],
          [{ labs: 250, lab: 200 }, 1200],
          [{ labs: 170, lab: 350 }, 1452],
        ] as [Px, number][]
      ).flatMap(([px, windowWidth]) => [
        crowded({ ...px }, windowWidth, ["labs", "lab"]),
        crowded({ ...px }, windowWidth, ["lab", "labs"]),
      ]),
    );
  });

  it("a command that fails is written down, not thrown", async () => {
    const t = setup(memento(), SIZE);
    t.width.keep("labs", { width: 170, windowWidth: wide }, on);
    await sleep(300);
    assert.equal(t.logged.length, 1);
    assert.equal(t.ran.at(-1), "setContext veolms.makingListRoom false");
  });
});

describe("showing the lab panel", () => {
  it("shows the view, widens it, then gives the keyboard back to the code", async () => {
    const did: string[] = [];
    await createShowStrip({
      run: async (c) => void did.push(c),
      size: async () => (did.push("size"), small),
      widen: async (s) => void did.push(`widen ${s?.width}`),
    })();
    assert.deepEqual(did, [
      "veolms.strip.focus",
      "size",
      "widen 290",
      "workbench.action.focusActiveEditorGroup",
    ]);
  });
});
