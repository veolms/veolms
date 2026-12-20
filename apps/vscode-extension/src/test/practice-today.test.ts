import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { LearningSummaryResponse } from "@veolms/contracts";

import { ApiError } from "../api.ts";
import { createToday, todayText, todayTooltip } from "../practice-today.ts";

const summary = (o: Partial<LearningSummaryResponse> = {}) =>
  ({
    todaySeconds: 12 * 60 + 59,
    todayGoalMinutes: 30,
    currentStreakDays: 4,
    goalCompletedToday: false,
    ...o,
  }) as LearningSummaryResponse;

describe("todayText", () => {
  it("shows the streak and the minutes", () => {
    assert.equal(todayText(summary()), "$(flame) 4 days · 12 of 30 min today");
  });
  it("says 1 day for a streak of one", () => {
    assert.equal(
      todayText(summary({ currentStreakDays: 1 })),
      "$(flame) 1 day · 12 of 30 min today",
    );
  });
  it("leaves the flame out with no streak", () => {
    assert.equal(
      todayText(summary({ currentStreakDays: 0 })),
      "12 of 30 min today",
    );
  });
  it("says the goal is met", () => {
    assert.equal(
      todayText(summary({ currentStreakDays: 5, goalCompletedToday: true })),
      "$(flame) 5 days · goal met today",
    );
  });
  it("shows nothing without a summary", () => {
    assert.equal(todayText(undefined), undefined);
  });
  it("names the product in the tooltip", () => {
    assert.match(todayTooltip("ProCodrr"), /same as on ProCodrr\./);
  });
});

function setup(
  get: (account: string | undefined) => Promise<unknown>,
  accounts: string[],
  now?: () => Date,
) {
  const shown: (string | undefined)[] = [];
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
  it("shows the text after a read", async () => {
    const { today, shown } = setup(async () => summary(), ["a", "a"]);
    await today.refresh("https://s.test");
    assert.deepEqual(shown, ["$(flame) 4 days · 12 of 30 min today"]);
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
    assert.deepEqual(shown, ["$(flame) 2 days · 12 of 30 min today"]);
  });
});
