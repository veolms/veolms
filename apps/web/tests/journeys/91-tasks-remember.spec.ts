/**
 * The Tasks page keeps its tab, search, status, priority, person, order and
 * open task: over a reload, Back and Forward, a visit to another section by the
 * menu, and not for another account.
 */
import type { Page } from "@playwright/test";

import { shortId } from "../../src/components/addressIds";
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

const search = (page: Page) =>
  page.getByRole("searchbox", { name: "Search tasks" });
const chip = (page: Page, name: string) =>
  page
    .getByRole("tablist", { name: "Filter by status" })
    .getByRole("tab", { name: new RegExp(`^${name}`, "u") });
const priority = (page: Page) =>
  // The list's filter comes first; an open task has a picker of its own.
  page.getByRole("button", { name: /^Priority/u }).first();
const sort = (page: Page) => page.getByRole("button", { name: /^Sort/u });
const person = (page: Page) => page.getByRole("button", { name: /^Assignee/u });
const card = (page: Page, title: string) =>
  page.getByRole("button", { name: title });
const view = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Tasks" }).getByRole("link", { name });
const menu = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true }).first();
const panel = (page: Page) => page.getByRole("button", { name: "Close panel" });
const addressOf = (page: Page) => {
  const { pathname, search: query } = new URL(page.url());
  return `${pathname}${query}`;
};

async function choose(page: Page, filter: typeof sort, option: string) {
  // An open menu has its own step for Back, and takes it away a moment after
  // it closed: a reload or Back in the same instant would cross with that.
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
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect.poll(step).toBe(before);
}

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
  await chip(page, "To do").click();
  await choose(page, priority, "High");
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
    await expect(chip(page, "To do")).toHaveAttribute("aria-selected", "true");
    await expect(priority(page)).toHaveAccessibleName("Priority: High");
    await expect(sort(page)).toHaveAccessibleName("Sort: Oldest activity");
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

  await test.step("another tab keeps search and order, not status and priority, and Back has them all", async () => {
    await view(page, "Given by me").click();
    await expect
      .poll(() => addressOf(page))
      .toBe(`/tasks?view=given&q=${label}&sort=oldest`);
    await expect(chip(page, "Open")).toHaveAttribute("aria-selected", "true");
    await expect(priority(page)).toHaveAccessibleName(
      "Priority: All priorities",
    );
    await page.goBack();
    await asLeft(false);
  });

  await test.step("the team's person", async () => {
    await view(page, "Team").click();
    await choose(page, person, "Nobody has it");
    const nobody = `/tasks?view=team&q=${label}&sort=oldest&assignee=none`;
    await expect.poll(() => addressOf(page)).toBe(nobody);
    await page.reload();
    await expect(person(page)).toHaveAccessibleName("Assignee: Nobody has it", {
      timeout: 60_000,
    });
    await choose(page, person, "Assignee: Anyone");
    await expect
      .poll(() => addressOf(page))
      .toBe(`/tasks?view=team&q=${label}&sort=oldest`);
  });

  await test.step("a half-filled new task: filtering beside it does not ask, leaving does, and the menu does not reopen it", async () => {
    await page.getByRole("button", { name: "New task" }).click();
    const title = page.getByRole("textbox", { name: "Title" });
    await title.fill("half typed");
    await choose(page, priority, "Low");
    await expect.poll(() => addressOf(page)).toContain("priority=low");
    await expect(title).toHaveValue("half typed");
    await menu(page, "Team").click();
    await page.getByRole("button", { name: "Leave", exact: true }).click();
    await expect(page).toHaveURL(/\/team/u);
    await menu(page, "Tasks").click();
    // The menu may give the parts in another order.
    await expect
      .poll(() => {
        const query = new URL(page.url()).searchParams;
        query.sort();
        return query.toString();
      })
      .toBe(`priority=low&q=${label}&sort=oldest&view=team`);
  });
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
    await chip(page, "To do").click();
    await choose(page, priority, "High");
    await choose(page, sort, "Oldest activity");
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
  await expect(person(page)).toHaveAccessibleName(
    `Assignee: ${next.displayName}`,
    { timeout: 60_000 },
  );
  await expect(chip(page, "All")).toHaveAttribute("aria-selected", "true");
  await choose(page, person, "Assignee: Anyone");
  await choose(page, person, next.displayName);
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

test("a person of the overview who is not in the list to choose from still filters", async ({
  page,
  academy,
}) => {
  const label = `cap${Date.now().toString(36)}`;
  const member = await academy.createLearner(label);
  await academy.signInAsAdmin();
  const role = await page.request.post(`${API}/team/roles`, {
    data: { name: `Role of ${label}`, permissions: ["tasks.read"] },
  });
  await page.request.put(`${API}/team/members/${member.userId}/roles`, {
    data: { roleIds: [(await role.json()).data.id] },
  });
  await createTask(page, {
    title: `${label} theirs`,
    assigneeId: member.userId,
  });
  await createTask(page, { title: `${label} mine` });
  // The list to choose from stops at 200 names: here it stops before them.
  await page.route(/\/v1\/tasks\/team/u, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const others = json.data.people.filter(
      (person: { id: string }) => person.id !== member.userId,
    );
    json.data.people = Array.from({ length: 200 }, (_, at) =>
      at < others.length
        ? others[at]
        : { ...others[0], id: crypto.randomUUID(), name: `Name ${at}` },
    );
    await route.fulfill({ response, json });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/tasks?view=team&q=${label}`);
  await expect(card(page, `${label} mine`)).toBeVisible({ timeout: 60_000 });
  await page
    .getByRole("region", { name: "Who has what" })
    .getByRole("button", { name: new RegExp(label, "u") })
    .click();
  await expect(card(page, `${label} mine`)).toHaveCount(0);
  await expect(card(page, `${label} theirs`)).toBeVisible();
  await page.reload();
  await expect(card(page, `${label} theirs`)).toBeVisible({ timeout: 60_000 });
  await expect(card(page, `${label} mine`)).toHaveCount(0);
});
