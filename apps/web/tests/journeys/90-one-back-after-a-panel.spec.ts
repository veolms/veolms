/**
 * An item opened from a list and closed again, however it was closed, leaves
 * the history as it was: one Back leaves the list, which keeps its filters
 * and its place. An item opened by a link closes to its list.
 */
import type { Locator, Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

const DAY = 24 * 60 * 60 * 1000;
const addressOf = (page: Page) => {
  const { pathname, search } = new URL(page.url());
  return `${pathname}${search}`;
};
const steps = (page: Page) => page.evaluate(() => history.state.idx as number);
const panel = (page: Page) =>
  page.getByRole("button", { name: "Close panel", exact: true });
const codeField = (page: Page) =>
  page.getByRole("textbox", { name: /Coupon Code/u });
const row = (page: Page, code: string) =>
  page.getByRole("button", { name: code, exact: true });

/** Coupons that one search finds, the newest first. */
async function coupons(page: Page, count: number) {
  const word = `B${Date.now().toString(36)}`.toUpperCase();
  const made: { code: string; id: string }[] = [];
  for (let n = 0; n < count; n++) {
    const code = `${word}${String.fromCharCode(65 + n)}`;
    const response = await page.request.post(`${API}/coupons`, {
      data: {
        code,
        discountType: "percentage",
        discountValue: 20,
        startsAt: new Date(Date.now() - DAY).toISOString(),
        expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    made.unshift({ code, id: (await response.json()).data.id });
  }
  return { word, made };
}

/** A page with another one before it, both in the app. */
async function openPage(
  page: Page,
  address: string,
  ready: Locator,
  before = "/students",
) {
  await page.goto(before);
  await expect(
    page.getByRole("textbox", { name: /search/iu }).first(),
  ).toBeVisible({ timeout: 60_000 });
  await page.evaluate((to) => {
    // As a link in the app: a step above this page.
    const idx = (history.state as { idx: number }).idx + 1;
    history.pushState({ idx, key: "list" }, "", to);
  }, address);
  await page.reload();
  await expect(ready).toBeVisible({ timeout: 60_000 });
}

/** Closed: the list as it was, one step from the page before it. */
async function closedToList(page: Page, list: string, at: number) {
  await expect(panel(page)).toHaveCount(0);
  await expect.poll(() => addressOf(page)).toBe(list);
  await expect.poll(() => steps(page)).toBe(at);
}

async function oneBackLeaves(page: Page) {
  await page.goBack();
  await expect(page).toHaveURL(/\/students$/u);
}

test.describe("on a phone that is busy", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("a step back that takes seconds is not taken twice", async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    const { word, made } = await coupons(page, 1);
    const { code } = made[0]!;
    const list = `/coupons?q=${word}`;
    // Every step back the page itself asks for comes late.
    await page.addInitScript(() => {
      const back = History.prototype.back;
      History.prototype.back = function () {
        window.setTimeout(() => back.call(this), 1_500);
      };
    });
    await openPage(page, list, row(page, code));
    const at = await steps(page);
    for (const way of ["Escape", "the cross"])
      await test.step(way, async () => {
        await row(page, code).click();
        await expect(codeField(page)).toHaveValue(code);
        await page.waitForTimeout(500);
        if (way === "Escape") await page.keyboard.press("Escape");
        else await panel(page).click();
        await closedToList(page, list, at);
        // One step too many would come now.
        await page.waitForTimeout(3_500);
        await closedToList(page, list, at);
      });
    await oneBackLeaves(page);
  });
});

for (const [device, viewport] of [
  ["a laptop", { width: 1440, height: 900 }],
  ["a phone", { width: 390, height: 844 }],
] as const) {
  test.describe(`on ${device}`, () => {
    const phone = viewport.width < 600;
    test.use({ viewport, hasTouch: phone });

    test("closing a coupon in any way leaves one Back to the page before the list", async ({
      page,
      academy,
    }) => {
      await academy.signInAsAdmin();
      const { word, made } = await coupons(page, 2);
      const [first, second] = made;
      const list = `/coupons?q=${word}`;
      await openPage(page, list, row(page, first!.code));
      const at = await steps(page);
      const ways: [string, () => Promise<unknown>][] = [
        ["Back", () => page.goBack()],
        ["Escape", () => page.keyboard.press("Escape")],
        ["the cross", () => panel(page).click()],
        [
          "the cross, twice at once",
          () =>
            panel(page).evaluate((cross: HTMLElement) => {
              cross.click();
              cross.click();
            }),
        ],
        ...(phone
          ? ([["a tap beside the sheet", () => page.mouse.click(195, 40)]] as [
              string,
              () => Promise<unknown>,
            ][])
          : []),
      ];
      for (const [way, close] of ways)
        await test.step(way, async () => {
          await row(page, first!.code).click();
          await expect(codeField(page)).toHaveValue(first!.code);
          await page.waitForTimeout(500);
          await close();
          await closedToList(page, list, at);
        });

      await test.step("after stepping to the next one and a reload", async () => {
        await row(page, first!.code).click();
        await expect(codeField(page)).toHaveValue(first!.code);
        await page.getByRole("button", { name: "Next coupon" }).click();
        await expect(codeField(page)).toHaveValue(second!.code);
        await page.reload();
        await expect(codeField(page)).toHaveValue(second!.code, {
          timeout: 60_000,
        });
        await page.waitForTimeout(500);
        await panel(page).click();
        await closedToList(page, list, at);
      });

      await test.step("Forward may open it again, and it closes as before", async () => {
        // As a person would: once the list is drawn again.
        await page.waitForTimeout(500);
        await page.goForward();
        await expect(codeField(page)).toHaveValue(second!.code);
        await page.waitForTimeout(500);
        await panel(page).click();
        await closedToList(page, list, at);
      });

      await test.step("unsaved typing is asked about first", async () => {
        await row(page, first!.code).click();
        const value = page.getByRole("spinbutton", { name: /Discount Value/u });
        await value.fill("33");
        const question = page.getByRole("dialog", {
          name: "Leave without saving?",
        });
        await panel(page).click();
        await question.getByRole("button", { name: "Stay" }).click();
        await expect(question).toBeHidden();
        await expect(value).toHaveValue("33");
        await page.waitForTimeout(500);
        await panel(page).click();
        await question.getByRole("button", { name: "Leave" }).click();
        await closedToList(page, list, at);
      });
      await oneBackLeaves(page);
    });

    test("a coupon opened by a link closes to its list, and does not go back", async ({
      page,
      academy,
    }) => {
      await academy.signInAsAdmin();
      const { made } = await coupons(page, 1);
      await page.goto("/students");
      await page.goto(`/coupons/${made[0]!.id}`);
      await expect(codeField(page)).toHaveValue(made[0]!.code, {
        timeout: 60_000,
      });
      await page.waitForTimeout(500);
      await panel(page).click();
      await expect(panel(page)).toHaveCount(0);
      await expect.poll(() => addressOf(page)).toBe("/coupons");
      await oneBackLeaves(page);
    });

    test("a form for a new member, and a deleted role, close the same way", async ({
      page,
      academy,
    }) => {
      await academy.signInAsAdmin();
      const add = page.getByRole("button", { name: "Add member" });
      await openPage(page, "/team/members", add);
      const at = await steps(page);
      await add.click();
      await expect(panel(page)).toBeVisible();
      await page.waitForTimeout(500);
      await panel(page).click();
      await closedToList(page, "/team/members", at);
      await oneBackLeaves(page);

      const name = `Role ${Date.now().toString(36)}`;
      const made = await page.request.post(`${API}/team/roles`, {
        data: { name, permissions: ["course.read"] },
      });
      expect(made.ok(), await made.text()).toBe(true);
      const role = page.getByRole("button", { name }).first();
      await openPage(page, "/team/roles", role);
      const from = await steps(page);
      await role.click();
      await page.getByRole("button", { name: "Edit permissions" }).click();
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      await page
        .getByRole("dialog", { name: `Delete ${name}?` })
        .getByRole("button", { name: "Delete" })
        .click();
      await closedToList(page, "/team/roles", from);
      await oneBackLeaves(page);
    });

    test("a deleted role leaves the address when the list comes back before the rest", async ({
      page,
      academy,
    }) => {
      await academy.signInAsAdmin();
      const name = `Role ${Date.now().toString(36)}`;
      const made = await page.request.post(`${API}/team/roles`, {
        data: { name, permissions: ["course.read"] },
      });
      expect(made.ok(), await made.text()).toBe(true);
      const role = page.getByRole("button", { name }).first();
      await openPage(page, "/team/roles", role);
      const from = await steps(page);
      await role.click();
      await page.getByRole("button", { name: "Edit permissions" }).click();
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      let answer = () => {};
      const listShown = new Promise<void>((resolve) => (answer = resolve));
      let held = 0;
      await page.route(/\/v1\/(me\/capabilities|auth\/me)$/u, async (route) => {
        held++;
        await listShown;
        await route.continue();
      });
      await page
        .getByRole("dialog", { name: `Delete ${name}?` })
        .getByRole("button", { name: "Delete" })
        .click();
      await expect(panel(page)).toHaveCount(0);
      expect(held).toBeGreaterThan(0);
      answer();
      await closedToList(page, "/team/roles", from);
      await oneBackLeaves(page);
    });

    // On a phone the open sheet lies over the rows and their menus.
    if (!phone)
      test("someone removed from the team leaves the address, and no one else's panel closes", async ({
        page,
        academy,
      }) => {
        await academy.signInAsAdmin();
        const send = async (
          how: "post" | "put",
          path: string,
          data: object,
        ) => {
          const answer = await page.request[how](`${API}${path}`, { data });
          expect(answer.ok(), await answer.text()).toBe(true);
          return (await answer.json()).data;
        };
        const name = `Role ${Date.now().toString(36)}`;
        const { id } = await send("post", "/team/roles", {
          name,
          permissions: ["course.read"],
        });
        const people = await Promise.all(
          ["one", "two"].map((label) => academy.createLearner(label)),
        );
        for (const { userId } of people)
          await send("put", `/team/members/${userId}/roles`, { roleIds: [id] });
        const [one, two] = people.map(({ email }) => email);
        const waiting = `waits-${Date.now().toString(36)}@flow.test`;
        await send("post", "/team/invitations", {
          emails: [waiting],
          roleIds: [id],
          kind: "preapproved",
        });
        const line = (email: string) =>
          page.getByRole("listitem").filter({ hasText: email });
        const remove = async (email: string) => {
          await line(email)
            .getByRole("button", { name: /^Actions/u })
            .click();
          await page
            .getByRole("menuitem", { name: "Remove from team" })
            .click();
          await page
            .getByRole("dialog", { name: /from the team\?$/u })
            .getByRole("button", { name: "Remove", exact: true })
            .click();
          await expect(line(email)).toHaveCount(0);
        };
        await openPage(page, "/team/members", line(two!));
        const from = await steps(page);
        const open = async (email: string) => {
          await line(email).getByRole("button").first().click();
          await expect(panel(page)).toBeVisible();
        };

        // Another person is open: theirs stays.
        await open(two!);
        const address = addressOf(page);
        await remove(one!);
        await expect(panel(page)).toBeVisible();
        expect(addressOf(page)).toBe(address);

        // What was typed about them goes with them, unasked.
        // The look-up by email waits: its answer would take the form away.
        let answer = () => {};
        const closed = new Promise<void>((resolve) => (answer = resolve));
        let held = 0;
        await page.route(
          (url) =>
            url.pathname.endsWith("/team/members") &&
            [...url.searchParams.values()].includes(two!),
          async (route) => {
            held++;
            await closed;
            await route.continue();
          },
        );
        await page.getByRole("textbox", { name: "Title" }).fill("Not saved");
        await remove(two!);
        await closedToList(page, "/team/members", from);
        await expect(
          page.getByRole("dialog", { name: "Leave without saving?" }),
        ).toHaveCount(0);
        expect(held).toBeGreaterThan(0);
        answer();
        await open(waiting);
        await remove(waiting);
        await closedToList(page, "/team/members", from);
        await oneBackLeaves(page);
      });

    test("a quiz, a new task and a new meeting close the same way", async ({
      page,
      academy,
    }) => {
      const title = `Quiz ${Date.now().toString(36)}`;
      const course = await academy.createCourse();
      await academy.createQuiz(course, 1, {
        title,
        questions: [
          {
            questionType: "single_choice",
            prompt: "Which keyword declares a constant?",
            points: 1,
            options: [
              { text: "var", isCorrect: false },
              { text: "const", isCorrect: true },
            ],
          },
        ],
      });
      await academy.signInAsAdmin();
      for (const [address, opener] of [
        ["/quizzes", page.getByRole("button", { name: title }).first()],
        ["/tasks", page.getByRole("button", { name: "New task" }).first()],
        [
          "/workshops",
          page.getByRole("button", { name: "New meeting" }).first(),
        ],
      ] as [string, Locator][])
        await test.step(address, async () => {
          await openPage(page, address, opener);
          const at = await steps(page);
          await opener.click();
          await expect(panel(page)).toBeVisible();
          expect(await steps(page)).toBeGreaterThan(at);
          await page.waitForTimeout(500);
          await panel(page).click();
          await closedToList(page, address, at);
          await oneBackLeaves(page);
        });
    });

    test("a student closes to the searched list, one Back from the page before", async ({
      page,
      academy,
    }) => {
      const learner = await academy.createLearner("oneback");
      await academy.signInAsAdmin();
      const list = `/students?q=${learner.username}`;
      const student = page.getByRole("row", {
        name: `View profile of ${learner.displayName}`,
      });
      await openPage(page, list, student, "/coupons");
      const at = await steps(page);
      for (const close of [
        () => panel(page).click(),
        () => page.keyboard.press("Escape"),
        () => page.goBack(),
      ]) {
        // The middle of the row is the email, which copies.
        await student.click({ position: { x: 8, y: 8 } });
        await expect(page).toHaveURL(
          new RegExp(`/students/${learner.username}\\?`, "u"),
        );
        await expect(panel(page)).toBeVisible();
        await page.waitForTimeout(500);
        await close();
        await closedToList(page, list, at);
      }
      await page.goBack();
      await expect(page).toHaveURL(/\/coupons$/u);
    });
  });
}

test("Leave on a slow phone closes a new coupon to the list, not further", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await academy.signInAsAdmin();
  await openPage(
    page,
    "/coupons",
    page.getByRole("button", { name: "Create coupon" }).first(),
  );
  const at = await steps(page);
  await page.getByRole("button", { name: "Create coupon" }).first().click();
  await codeField(page).fill("SLOW");
  // From here each frame comes late, as on a busy phone: the sheet has not
  // got its own Back step again when the question closes.
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (run) =>
      frame(() => setTimeout(() => run(performance.now()), 150));
  });
  await page.getByRole("button", { name: "Cancel" }).click();
  await page
    .getByRole("dialog", { name: "Leave without saving?" })
    .getByRole("button", { name: "Leave" })
    .click();
  await expect(codeField(page)).toHaveCount(0);
  await closedToList(page, "/coupons", at);
  await oneBackLeaves(page);
});

test("filters changed beside an open coupon, and the list's place, stay after closing", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { word, made } = await coupons(page, 10);
  await page.setViewportSize({ width: 1900, height: 600 });
  await openPage(page, `/coupons?q=${word}`, row(page, made[0]!.code));
  const at = await steps(page);
  const list = `/coupons?q=${word}&status=active`;
  const target = row(page, made[7]!.code);
  for (const close of [() => panel(page).click(), () => page.goBack()]) {
    await target.scrollIntoViewIfNeeded();
    await target.click();
    await expect(codeField(page)).toHaveValue(made[7]!.code);
    await page.getByRole("button", { name: /^Status filter/u }).click();
    await page.getByText("Active", { exact: true }).last().click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect.poll(() => addressOf(page)).toContain("status=active");
    await target.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await close();
    await closedToList(page, list, at);
    await page.waitForTimeout(300);
    await expect(target).toBeInViewport();
    // Back to the first state for the other way.
    await page.getByRole("button", { name: /^Status filter/u }).click();
    await page.getByText("Active", { exact: true }).last().click();
    await page.getByRole("button", { name: "Done" }).click();
    await expect.poll(() => addressOf(page)).toBe(`/coupons?q=${word}`);
  }
  await oneBackLeaves(page);
});

test("a filter chosen on a phone stays after a reload with the filter window still open", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { word, made } = await coupons(page, 1);
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, `/coupons?q=${word}`, row(page, made[0]!.code));
  const at = await steps(page);
  const list = `/coupons?q=${word}&status=active`;
  const filters = page.getByRole("button", { name: /^Filters/u });
  const inUse = page.getByText("1 of 3 in use");
  await filters.click();
  await page.getByRole("button", { name: /^Status filter/u }).click();
  await page.getByText("Active", { exact: true }).last().click();
  await page.getByRole("button", { name: "Done" }).last().click();
  await expect(inUse).toBeVisible();
  await expect.poll(() => addressOf(page)).toBe(list);
  await page.waitForTimeout(500);

  await page.reload();
  await expect(row(page, made[0]!.code)).toBeVisible({ timeout: 60_000 });
  await expect(inUse).toHaveCount(0);
  await expect(filters).toHaveAccessibleName("Filters, 1 in use");
  await filters.click();
  await expect(inUse).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(inUse).toHaveCount(0);
  await expect.poll(() => steps(page)).toBe(at);
  expect(addressOf(page)).toBe(list);
  await expect(filters).toHaveAccessibleName("Filters, 1 in use");
  await oneBackLeaves(page);
});

test("with the page edge to edge, a coupon is made and a task's form opens in sight, beside the list", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/settings/sidebar");
  await page.getByText("Edge-to-edge", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-content-layout",
    "edge-to-edge",
  );

  // A press scrolls to what it presses, so only asking what is in sight finds
  // a panel that opened beneath the list.
  await page.goto("/coupons");
  const create = page.getByRole("button", { name: "Create coupon" });
  await create.first().click({ timeout: 60_000 });
  await expect(panel(page)).toBeInViewport({ ratio: 1 });
  await expect(create.first()).toBeInViewport({ ratio: 1 });
  const code = `EDGE${Date.now().toString(36)}`.toUpperCase();
  await codeField(page).fill(code);
  await create.last().click();
  await expect(panel(page)).toHaveCount(0);
  await row(page, code).click();
  await expect(panel(page)).toBeInViewport({ ratio: 1 });
  await expect(codeField(page)).toHaveValue(code);

  await page.goto("/tasks");
  await page.getByRole("button", { name: "New task" }).first().click();
  await expect(panel(page)).toBeInViewport({ ratio: 1 });
});

for (const [device, width] of [
  ["a laptop, with a small window over the form", 1440],
  ["a phone", 390],
] as const) {
  test(`Stay keeps the open coupon's address when the step forward is slow: ${device}`, async ({
    page,
    academy,
  }) => {
    // The router takes a stopped Back back by a step forward. Slow here, as on
    // a busy computer, so that everything else comes before it.
    await page.addInitScript(() => {
      const { go } = History.prototype;
      History.prototype.go = function (delta) {
        if (delta && delta > 0) setTimeout(() => go.call(this, delta), 300);
        else go.call(this, delta);
      };
      const { traverseTo } = Navigation.prototype;
      Navigation.prototype.traverseTo = function (key) {
        const gone = new Promise<NavigationHistoryEntry>((resolve) => {
          setTimeout(
            () => void traverseTo.call(this, key).finished?.then(resolve),
            300,
          );
        });
        return { committed: gone, finished: gone };
      };
    });
    await page.setViewportSize({ width, height: 844 });
    await academy.signInAsAdmin();
    const { word, made } = await coupons(page, 1);
    const { code } = made[0]!;
    const list = `/coupons?q=${word}`;
    const value = page.getByRole("spinbutton", { name: /Discount Value/u });
    const question = page.getByRole("dialog", {
      name: "Leave without saving?",
    });
    const cross = (times = 1) =>
      panel(page).evaluate((button: HTMLElement, presses) => {
        for (let n = 0; n < presses; n++)
          setTimeout(() => button.click(), n * 150);
      }, times);
    await openPage(page, list, row(page, code));
    const at = await steps(page);
    let address = "";
    const open = async () => {
      await row(page, code).click();
      await expect(codeField(page)).toHaveValue(code);
      await value.fill("33");
      await page.waitForTimeout(500);
    };
    const stay = async () => {
      await question.getByRole("button", { name: "Stay" }).click();
      await expect(question).toBeHidden();
      await page.waitForTimeout(500);
      expect(addressOf(page)).toBe(address);
      await expect(value).toHaveValue("33");
    };

    await open();
    address = addressOf(page);
    for (const [way, close] of [
      ["the cross", () => cross()],
      ["the cross, twice", () => cross(2)],
      ["Back", () => page.evaluate(() => history.back())],
      // On a laptop only a window over the panel has a Back step of its own.
      ...(width === 1440
        ? ([
            [
              "the cross, with the calendar open",
              async () => {
                await page.getByRole("button", { name: /^Expires/u }).click();
                await page.waitForFunction(
                  () => "__veolmsOverlayHistoryEntry" in history.state,
                );
                await cross();
              },
            ],
          ] as const)
        : []),
    ] as const)
      await test.step(`${way}, then Stay`, async () => {
        await close();
        await stay();
      });

    await test.step("a second Back right behind the first leaves the form open", async () => {
      // Pressed as the first one arrives, before the page has drawn anything.
      await page.evaluate(() => {
        window.addEventListener("popstate", () => history.back(), {
          once: true,
        });
        history.back();
      });
      await page.waitForTimeout(1500);
      // The second one may have answered the question: that is "Stay" too.
      if (await question.isVisible())
        await question.getByRole("button", { name: "Stay" }).click();
      await expect(question).toBeHidden();
      await page.waitForTimeout(500);
      expect(addressOf(page)).toBe(address);
      await expect(value).toHaveValue("33");
    });

    await test.step("after a reload it is still open, and one Back closes it", async () => {
      await page.reload();
      await expect(codeField(page)).toHaveValue(code, { timeout: 60_000 });
      await page.waitForTimeout(500);
      await page.goBack();
      await closedToList(page, list, at);
    });

    await test.step("Stay, then Leave, closes it without loading the page again", async () => {
      await open();
      await page.evaluate(() => {
        document.documentElement.dataset.sameLoad = "yes";
      });
      await cross();
      await stay();
      await cross();
      await question.getByRole("button", { name: "Leave" }).click();
      await closedToList(page, list, at);
      await expect(page.locator("html")).toHaveAttribute(
        "data-same-load",
        "yes",
      );
    });
    await oneBackLeaves(page);
  });
}
