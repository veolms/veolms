/**
 * The Tasks page keeps its search, whose tasks, status, priority, order and
 * open task: over a reload, Back and Forward, a visit to another section by the
 * menu, and not for another account.
 */
import type { Page } from "@playwright/test";

import { shortId } from "../../src/components/addressIds";
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

const search = (page: Page) =>
  page.getByRole("searchbox", { name: "Search tasks" });
const status = (page: Page) =>
  page.getByRole("button", { name: /^Status filter/u });
const priority = (page: Page) =>
  page.getByRole("button", { name: /^Priorities filter/u });
const sort = (page: Page) => page.getByRole("button", { name: /^Order:/u });
const whose = (page: Page) =>
  page.getByRole("button", { name: /^Whose tasks/u });
const card = (page: Page, title: string) =>
  page.getByRole("button", { name: title, exact: true });
const menu = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true }).first();
const panel = (page: Page) => page.getByRole("button", { name: "Close panel" });
const addressOf = (page: Page) => {
  const { pathname, search: query } = new URL(page.url());
  return `${pathname}${query}`;
};

/**
 * Opens a filter, makes the choice in its menu and waits until it is shut: an
 * open menu has its own step for Back, taken away a moment after it closed.
 */
async function inMenu(
  page: Page,
  filter: typeof sort,
  choice: () => Promise<void>,
) {
  const step = () =>
    page.evaluate(
      () =>
        (history.state as Record<string, unknown> | null)
          ?.__veolmsOverlayHistoryEntry ?? "",
    );
  const before = await step();
  // A panel sliding in moves the filters. Pressed on its way, Playwright
  // scrolls a box nobody can scroll by hand, and that closes the menu.
  let place = "";
  await expect
    .poll(async () => {
      const last = place;
      place = JSON.stringify(await filter(page).boundingBox());
      return place === last;
    })
    .toBe(true);
  await filter(page).click();
  await choice();
  await expect.poll(step).toBe(before);
}

const done = (page: Page) =>
  page.getByRole("button", { name: "Done", exact: true }).click();

/** Whose tasks and Order: one press chooses and closes. */
const choose = (page: Page, filter: typeof sort, option: string) =>
  inMenu(page, filter, () =>
    page.getByRole("radiogroup").getByText(option, { exact: true }).click(),
  );

/** Status and Priorities: ticks, applied by Done. */
const tick = (page: Page, filter: typeof sort, ...options: string[]) =>
  inMenu(page, filter, async () => {
    for (const option of options)
      await page
        .getByRole("checkbox", { name: option, exact: true })
        .click({ force: true });
    await done(page);
  });

async function createTask(page: Page, data: object) {
  const response = await page.request.post(`${API}/tasks`, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data.task.id as number;
}

test("a tab, a search, filters, an order and an open task survive a reload, Back and Forward, and another section", async ({
  page,
  academy,
}) => {
  const label = `task${Date.now().toString(36)}`;
  await academy.signInAsAdmin();
  const id = await createTask(page, {
    title: `${label} one`,
    priority: "high",
  });
  await createTask(page, { title: `${label} two`, priority: "high" });
  // Wide enough for the filters beside the open task.
  await page.setViewportSize({ width: 1900, height: 1000 });
  await page.goto("/team");
  await menu(page, "Tasks").click();
  await expect(search(page)).toBeVisible({ timeout: 60_000 });

  await search(page).pressSequentially(label, { delay: 40 });
  await expect.poll(() => addressOf(page)).toBe(`/tasks?q=${label}`);
  // The list opens on what is open: To do and Doing.
  await tick(page, status, "Doing");
  await tick(page, priority, "High");
  await choose(page, sort, "Oldest activity");
  const filters = `?q=${label}&status=todo&priority=high&sort=oldest`;
  await expect.poll(() => addressOf(page)).toBe(`/tasks${filters}`);

  await test.step("one Back leaves the list after choices from its menus", async () => {
    await page.goBack();
    await expect(page).toHaveURL(/\/team/u);
    await page.goForward();
    await expect.poll(() => addressOf(page)).toBe(`/tasks${filters}`);
  });

  await card(page, `${label} one`).click();
  await expect(panel(page)).toBeVisible();
  const left = `/tasks/${id}${filters}`;
  await expect.poll(() => addressOf(page)).toBe(left);

  const asLeft = async (open: boolean) => {
    await expect(search(page)).toHaveValue(label, { timeout: 60_000 });
    await expect(status(page)).toHaveAccessibleName("Status filter: To do");
    await expect(priority(page)).toHaveAccessibleName(
      "Priorities filter: High",
    );
    await expect(sort(page)).toHaveAccessibleName("Order: Oldest activity");
    await expect(card(page, `${label} two`)).toBeVisible();
    await expect(panel(page)).toHaveCount(open ? 1 : 0);
  };

  await test.step("a reload", async () => {
    await page.reload();
    await asLeft(true);
  });

  await test.step("Back and Forward", async () => {
    await page.goBack();
    await asLeft(false);
    await page.goForward();
    await asLeft(true);
  });

  await test.step("another section and back by the menu", async () => {
    await menu(page, "Team").click();
    await expect(page).toHaveURL(/\/team/u);
    await menu(page, "Tasks").click();
    await asLeft(true);
    expect(addressOf(page)).toBe(left);
  });

  await test.step("pressing Tasks while there closes the task, not the filters", async () => {
    await menu(page, "Tasks").click();
    await asLeft(false);
    expect(addressOf(page)).toBe(`/tasks${filters}`);
  });

  await test.step("a choice made beside the open task stays after closing, and one Back leaves", async () => {
    await menu(page, "Team").click();
    await menu(page, "Tasks").click();
    await card(page, `${label} one`).click();
    await choose(page, sort, "Due soonest");
    await panel(page).click();
    await expect(panel(page)).toHaveCount(0);
    const changed = `/tasks${filters.replace("sort=oldest", "sort=due")}`;
    await expect.poll(() => addressOf(page)).toBe(changed);
    await page.goBack();
    await expect(page).toHaveURL(/\/team/u);
    await page.goForward();
    await expect.poll(() => addressOf(page)).toBe(changed);
    await choose(page, sort, "Oldest activity");
  });

  await test.step("another list keeps search, filters and order, and Back has the first again", async () => {
    await choose(page, whose, "Given by me");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("view"))
      .toBe("given");
    await expect(search(page)).toHaveValue(label);
    await expect(status(page)).toHaveAccessibleName("Status filter: To do");
    await choose(page, whose, "My tasks");
    await expect.poll(() => addressOf(page)).toBe(`/tasks${filters}`);
  });

  await test.step("the team's person", async () => {
    await choose(page, whose, "Nobody has it");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("assignee"))
      .toBe("none");
    await page.reload();
    await expect(whose(page)).toHaveAccessibleName(
      "Whose tasks: Nobody has it",
      { timeout: 60_000 },
    );
    await choose(page, whose, "Team");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("assignee"))
      .toBeNull();
  });

  await test.step("a half-filled new task: nothing asks on leaving, and it waits for the next time", async () => {
    await page.getByRole("button", { name: "New task" }).click();
    const title = page.getByRole("textbox", { name: "Title" });
    await title.fill("half typed");
    await tick(page, priority, "Low");
    await expect.poll(() => addressOf(page)).toContain("low");
    await expect(title).toHaveValue("half typed");
    await menu(page, "Team").click();
    await expect(page).toHaveURL(/\/team/u);
    await menu(page, "Tasks").click();
    await expect(search(page)).toHaveValue(label, { timeout: 60_000 });
    await expect(panel(page)).toHaveCount(0);
    await page.getByRole("button", { name: "New task" }).click();
    await expect(title).toHaveValue("half typed");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "New task" }).click();
    await expect(title).toHaveValue("");
  });
});

test("task addresses saved before this design still open their list", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  for (const [address, whoseName, statusName] of [
    ["?view=given", "Given by me", "Status"],
    ["?view=team&status=all", "Team", "Any status"],
    ["?status=open", "My tasks", "Status"],
    ["?status=done", "My tasks", "Done"],
    ["?view=team&status=overdue", "Team", "Overdue"],
  ] as const) {
    await page.goto(`/tasks${address}`);
    await expect(whose(page)).toHaveAccessibleName(
      `Whose tasks: ${whoseName}`,
      { timeout: 60_000 },
    );
    await expect(status(page)).toHaveAccessibleName(
      `Status filter: ${statusName}`,
    );
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("filters survive a reload, Back closes the task then leaves, and the menu comes back to them", async ({
    page,
    academy,
  }) => {
    const label = `phone${Date.now().toString(36)}`;
    await academy.signInAsAdmin();
    const id = await createTask(page, { title: label, priority: "high" });
    const go = async (name: string) => {
      const bar = page.getByRole("navigation", { name: /mobile navigation/u });
      await expect(bar).toBeVisible({ timeout: 60_000 });
      const inBar = bar.getByRole("link", { name, exact: true });
      if (await inBar.count()) return inBar.click();
      await page.getByRole("button", { name: /^You/u }).click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    };
    await page.goto("/team");
    await go("Tasks");
    await search(page).fill(label, { timeout: 60_000 });
    await expect.poll(() => addressOf(page)).toBe(`/tasks?q=${label}`);
    const inWindow = async (choices: () => Promise<void>) => {
      await inMenu(
        page,
        (p) => p.getByRole("button", { name: /^Filters/u }),
        async () => {
          await choices();
          await done(page);
        },
      );
    };
    await inWindow(async () => {
      await tick(page, status, "Doing");
      await tick(page, priority, "High");
      await choose(page, sort, "Oldest activity");
    });
    const left = `/tasks?q=${label}&status=todo&priority=high&sort=oldest`;
    await expect.poll(() => addressOf(page)).toBe(left);

    await page.reload();
    await expect(search(page)).toHaveValue(label, { timeout: 60_000 });
    await inWindow(async () => {
      await expect(status(page)).toHaveAccessibleName("Status filter: To do");
      await expect(sort(page)).toHaveAccessibleName("Order: Oldest activity");
    });

    await card(page, `${label} one`).click();
    await choose(page, sort, "Due soonest");
    await panel(page).click();
    await expect(panel(page)).toHaveCount(0);
    const changed = `/tasks${filters.replace("sort=oldest", "sort=due")}`;
    await expect.poll(() => addressOf(page)).toBe(changed);
    await page.goBack();
    await expect(page).toHaveURL(/\/team/u);
    await page.goForward();
    await expect.poll(() => addressOf(page)).toBe(changed);
    await choose(page, sort, "Oldest activity");
  });

  await test.step("another list keeps search, filters and order, and Back has the first again", async () => {
    await choose(page, whose, "Given by me");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("view"))
      .toBe("given");
    await expect(search(page)).toHaveValue(label);
    await expect(status(page)).toHaveAccessibleName("Status filter: To do");
    await choose(page, whose, "My tasks");
    await expect.poll(() => addressOf(page)).toBe(`/tasks${filters}`);
  });

  await test.step("the team's person", async () => {
    await choose(page, whose, "Nobody has it");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("assignee"))
      .toBe("none");
    await page.reload();
    await expect(whose(page)).toHaveAccessibleName(
      "Whose tasks: Nobody has it",
      { timeout: 60_000 },
    );
    await choose(page, whose, "Team");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("assignee"))
      .toBeNull();
  });

  await test.step("a half-filled new task: nothing asks on leaving, and it waits for the next time", async () => {
    await page.getByRole("button", { name: "New task" }).click();
    const title = page.getByRole("textbox", { name: "Title" });
    await title.fill("half typed");
    await tick(page, priority, "Low");
    await expect.poll(() => addressOf(page)).toContain("low");
    await expect(title).toHaveValue("half typed");
    await menu(page, "Team").click();
    await expect(page).toHaveURL(/\/team/u);
    await menu(page, "Tasks").click();
    await expect(search(page)).toHaveValue(label, { timeout: 60_000 });
    await expect(panel(page)).toHaveCount(0);
    await page.getByRole("button", { name: "New task" }).click();
    await expect(title).toHaveValue("half typed");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "New task" }).click();
    await expect(title).toHaveValue("");
  });
});

test("task addresses saved before this design still open their list", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  for (const [address, whoseName, statusName] of [
    ["?view=given", "Given by me", "Status"],
    ["?view=team&status=all", "Team", "Any status"],
    ["?status=open", "My tasks", "Status"],
    ["?status=done", "My tasks", "Done"],
    ["?view=team&status=overdue", "Team", "Overdue"],
  ] as const) {
    await page.goto(`/tasks${address}`);
    await expect(whose(page)).toHaveAccessibleName(
      `Whose tasks: ${whoseName}`,
      { timeout: 60_000 },
    );
    await expect(status(page)).toHaveAccessibleName(
      `Status filter: ${statusName}`,
    );
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("filters survive a reload, Back closes the task then leaves, and the menu comes back to them", async ({
    page,
    academy,
  }) => {
    const label = `phone${Date.now().toString(36)}`;
    await academy.signInAsAdmin();
    const id = await createTask(page, { title: label, priority: "high" });
    const go = async (name: string) => {
      const bar = page.getByRole("navigation", { name: /mobile navigation/u });
      await expect(bar).toBeVisible({ timeout: 60_000 });
      const inBar = bar.getByRole("link", { name, exact: true });
      if (await inBar.count()) return inBar.click();
      await page.getByRole("button", { name: /^You/u }).click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    };
    await page.goto("/team");
    await go("Tasks");
    await search(page).fill(label, { timeout: 60_000 });
    await expect.poll(() => addressOf(page)).toBe(`/tasks?q=${label}`);
    const inWindow = async (choices: () => Promise<void>) => {
      await inMenu(
        page,
        (p) => p.getByRole("button", { name: /^Filters/u }),
        async () => {
          await choices();
          await done(page);
        },
      );
    };
    await inWindow(async () => {
      await tick(page, status, "Doing");
      await tick(page, priority, "High");
      await choose(page, sort, "Oldest activity");
    });
    const left = `/tasks?q=${label}&status=todo&priority=high&sort=oldest`;
    await expect.poll(() => addressOf(page)).toBe(left);

    await page.reload();
    await expect(search(page)).toHaveValue(label, { timeout: 60_000 });
    await expect(chip(page, "To do")).toHaveAttribute("aria-selected", "true");
    await expect(priority(page)).toHaveAccessibleName("Priority: High");
    await expect(sort(page)).toHaveAccessibleName("Sort: Oldest activity");

    await card(page, label).click();
    await expect(panel(page)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/tasks/${id}\\?`, "u"));
    await page.goBack();
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(() => addressOf(page)).toBe(left);
    await page.goBack();
    await expect(page).toHaveURL(/\/team/u);

    await go("Tasks");
    await expect(search(page)).toHaveValue(label);
    await expect.poll(() => addressOf(page)).toBe(left);
  });
});

test("the next account in the tab does not get the last one's task filters", async ({
  page,
  academy,
}) => {
  const next = await academy.createLearner("nextstaff");
  await academy.signInAsAdmin();
  const role = await page.request.post(`${API}/team/roles`, {
    data: { name: `Role of ${next.username}`, permissions: ["course.read"] },
  });
  expect(role.ok(), await role.text()).toBe(true);
  const given = await page.request.put(
    `${API}/team/members/${next.userId}/roles`,
    { data: { roleIds: [(await role.json()).data.id] } },
  );
  expect(given.ok(), await given.text()).toBe(true);
  // An address saved before ids were short still works.
  const left = `/tasks?view=team&q=private&status=all&assignee=${next.userId}`;
  await page.goto(left);
  await expect(whose(page)).toHaveAccessibleName(
    `Whose tasks: ${next.displayName}`,
    { timeout: 60_000 },
  );
  await expect(status(page)).toHaveAccessibleName("Status filter: Any status");
  await choose(page, whose, "Team");
  await choose(page, whose, next.displayName);
  await menu(page, "Team").click();
  await expect(menu(page, "Tasks")).toHaveAttribute(
    "href",
    `/tasks?view=team&q=private&status=all&assignee=${shortId(next.userId)}`,
  );

  await academy.signInAs(next);
  await page.evaluate(
    (id) => localStorage.setItem(`veolms-role-${id}`, "creator"),
    next.userId,
  );
  await page.goto("/courses");
  await expect(menu(page, "Tasks")).toHaveAttribute("href", "/tasks", {
    timeout: 60_000,
  });
  await menu(page, "Tasks").click();
  await expect(search(page)).toHaveValue("");
});
