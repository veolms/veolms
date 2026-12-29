import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";

import type { LearningSummaryResponse } from "@veolms/contracts";

import { ApiError } from "../api.ts";
import { cameBack, createToday, todayWords } from "../practice-today.ts";

const summary = (o: Partial<LearningSummaryResponse> = {}) =>
  ({
    todaySeconds: 12 * 60 + 59,
    todayGoalMinutes: 30,
    currentStreakDays: 4,
    goalCompletedToday: false,
    ...o,
  }) as LearningSummaryResponse;

describe("todayWords", () => {
  it("says the minutes short for the bar, and with the streak for the hover", () => {
    assert.deepEqual(
      todayWords(
        summary({
          todaySeconds: 299,
          todayGoalMinutes: 15,
          currentStreakDays: 3,
        }),
      ),
      {
        short: "4 of 15 min",
        long: "4 of 15 minutes today. 3 days in a row.",
      },
    );
  });
  it("says the goal is met, and 1 day for a streak of one", () => {
    assert.deepEqual(
      todayWords(summary({ goalCompletedToday: true, currentStreakDays: 1 })),
      { short: "Goal met", long: "Goal met today. 1 day in a row." },
    );
  });
  it("leaves the streak out with none", () => {
    assert.equal(
      todayWords(
        summary({
          currentStreakDays: 0,
          todaySeconds: 0,
          todayGoalMinutes: 15,
        }),
      ).long,
      "0 of 15 minutes today.",
    );
  });
});

function setup(
  get: (account: string | undefined) => Promise<unknown>,
  accounts: string[],
  now?: () => Date,
) {
  const shown: ({ short: string; long: string } | undefined)[] = [];
  let i = 0;
  const today = createToday({
    api: {
      account: async () => accounts[Math.min(i++, accounts.length - 1)],
      get: ((_s: string, _p: string, _schema: unknown, account?: string) =>
        get(account)) as never,
    },
    show: (text) => void shown.push(text),
    now,
  });
  return { today, shown };
}

describe("createToday", () => {
  it("shows the words after a read", async () => {
    const { today, shown } = setup(async () => summary(), ["a", "a"]);
    await today.refresh("https://s.test");
    assert.deepEqual(shown, [
      {
        short: "12 of 30 min",
        long: "12 of 30 minutes today. 4 days in a row.",
      },
    ]);
  });

  it("asks for the account it captured", async () => {
    let asked: string | undefined;
    const { today } = setup(async (a) => ((asked = a), summary()), ["a", "a"]);
    await today.refresh("https://s.test");
    assert.equal(asked, "a");
  });

  it("shows nothing when the account changed while the reply came", async () => {
    const { today, shown } = setup(async () => summary(), ["a", "b"]);
    await today.refresh("https://s.test");
    assert.deepEqual(shown, []);
  });

  it("shows nothing when signed out", async () => {
    const { today, shown } = setup(async () => summary(), [undefined as never]);
    await today.refresh("https://s.test");
    assert.deepEqual(shown, [undefined]);
  });

  it("keeps the last text when offline", async () => {
    let fail = false;
    const { today, shown } = setup(async () => {
      if (fail) throw new ApiError(0, "offline");
      return summary();
    }, ["a"]);
    await today.refresh("https://s.test");
    fail = true;
    await today.refresh("https://s.test");
    assert.equal(shown.length, 1);
  });

  it("offline the next day drops the text it read the day before", async () => {
    let fail = false;
    let day = new Date(2026, 11, 20, 23, 50);
    const { today, shown } = setup(
      async () => {
        if (fail) throw new ApiError(0, "offline");
        return summary({ goalCompletedToday: true });
      },
      ["a"],
      () => day,
    );
    await today.refresh("https://s.test");
    fail = true;
    day = new Date(2026, 11, 20, 23, 59);
    await today.refresh("https://s.test");
    assert.equal(shown.length, 1); // same day: kept
    day = new Date(2026, 11, 21, 0, 5);
    await today.refresh("https://s.test");
    assert.deepEqual(shown.slice(1), [undefined]);
  });

  it("hides on 401 and 404", async () => {
    for (const status of [401, 404]) {
      const { today, shown } = setup(async () => {
        throw new ApiError(status, "no");
      }, ["a"]);
      await today.refresh("https://s.test");
      assert.deepEqual(shown, [undefined], String(status));
    }
  });

  it("clear hides", () => {
    const { today, shown } = setup(async () => summary(), ["a"]);
    today.clear();
    assert.deepEqual(shown, [undefined]);
  });

  it("hides A's numbers when B's read fails offline", async () => {
    let fail = false;
    const { today, shown } = setup(async () => {
      if (fail) throw new ApiError(0, "offline");
      return summary();
    }, ["a", "a", "b", "b"]);
    await today.refresh("https://s.test");
    fail = true;
    await today.refresh("https://s.test");
    assert.equal(shown.length, 2);
    assert.equal(shown[1], undefined);
  });

  it("drops a slower earlier reply", async () => {
    const waits: (() => void)[] = [];
    let n = 0;
    const { today, shown } = setup(
      () =>
        new Promise((resolve) => {
          const mine = ++n;
          waits.push(() =>
            resolve(summary({ currentStreakDays: mine === 1 ? 1 : 2 })),
          );
        }),
      ["a"],
    );
    const first = today.refresh("https://s.test");
    await new Promise((r) => setImmediate(r));
    const second = today.refresh("https://s.test");
    await new Promise((r) => setImmediate(r));
    waits[1]!();
    await second;
    waits[0]!();
    await first;
    assert.deepEqual(
      shown.map((words) => words?.long),
      ["12 of 30 minutes today. 2 days in a row."],
    );
  });
});

describe("asking for today's numbers", () => {
  const SITE = "https://s.test";
  const settle = () => new Promise((r) => setImmediate(r));
  function counted(now?: () => Date) {
    let gets = 0;
    const made = setup(async () => (gets++, summary()), ["a"], now);
    return { ...made, gets: () => gets };
  }

  it("asks at once when nothing is shown, and once for calls close together after", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const t = counted();
      t.today.ask(SITE);
      mock.timers.tick(0);
      await settle();
      assert.equal(t.gets(), 1);
      for (let i = 0; i < 4; i++) t.today.ask(SITE);
      mock.timers.tick(499);
      await settle();
      assert.equal(t.gets(), 1);
      mock.timers.tick(1);
      await settle();
      assert.equal(t.gets(), 2);
      // Another account: nothing on screen, so no wait.
      t.today.clear();
      t.today.ask(SITE);
      mock.timers.tick(0);
      await settle();
      assert.equal(t.gets(), 3);
    } finally {
      mock.timers.reset();
    }
  });

  it("a clear drops the call that was waiting", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const t = counted();
      await t.today.refresh(SITE);
      t.today.ask(SITE);
      t.today.clear();
      mock.timers.tick(1000);
      await settle();
      assert.equal(t.gets(), 1);
    } finally {
      mock.timers.reset();
    }
  });

  it("is old after a minute, on another day or site, and with nothing shown", async () => {
    let now = new Date(2026, 11, 20, 23, 59, 30);
    const t = counted(() => now);
    assert.equal(t.today.stale(SITE), true);
    await t.today.refresh(SITE);
    assert.equal(t.today.stale(SITE), false);
    assert.equal(t.today.stale("https://other.test"), true);
    now = new Date(2026, 11, 21, 0, 0, 1);
    assert.equal(t.today.stale(SITE), true);
    now = new Date(2026, 11, 20, 23, 59, 59);
    assert.equal(t.today.stale(SITE), false);
    await t.today.refresh(SITE);
    now = new Date(now.getTime() + 60_001);
    assert.equal(t.today.stale(SITE), true);
  });

  it("counts only a change from away to back", () => {
    const back = cameBack(true);
    assert.equal(back(true), false);
    assert.equal(back(false), false);
    assert.equal(back(true), true);
    assert.equal(back(true), false);
    assert.equal(cameBack(false)(true), true);
  });
});
