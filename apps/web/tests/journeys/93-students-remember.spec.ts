/**
 * The Students list keeps its search, course, student type, order and open student:
 * over a reload, Back and Forward, a visit to another section by the menu, and
 * not for another account.
 */
import type { Page } from "@playwright/test";

import { shortId } from "../../src/components/addressIds";
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

const search = (page: Page) =>
  page.getByRole("textbox", { name: "Search students" });
const course = (page: Page) =>
  page.getByRole("button", { name: /^Course filter/u });
const type = (page: Page) =>
  page.getByRole("button", { name: /^Student type/u });
const sort = (page: Page) =>
  page.getByRole("button", { name: /^Sort students/u });
const menu = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true }).first();
const list = (page: Page) => page.getByRole("main", { name: "Students List" });
const panel = (page: Page) => page.getByRole("button", { name: "Close panel" });
const addressOf = (page: Page) => {
  const { pathname, search: query } = new URL(page.url());
  return `${pathname}${query}`;
};

/** The middle of a row may be the email, which copies: press its corner. */
const openStudent = (page: Page, name: string) =>
  list(page)
    .getByRole("row", { name: `View profile of ${name}` })
    .click({ position: { x: 8, y: 8 } });

/** Student type and Sort: one tick of several, applied by Done. */
async function choose(page: Page, filter: typeof type, option: string) {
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
  await page.getByRole("radiogroup").getByText(option, { exact: true }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect.poll(step).toBe(before);
}

test("a search, filters, an order and an open student survive a reload, Back and Forward, and another section", async ({
  page,
  academy,
}) => {
  const label = `keep${Date.now().toString(36)}`;
  const given = await academy.createCourse({ title: `Course ${label}` });
  const first = await academy.createLearner(label);
  const second = await academy.createLearner(label);
  await academy.giveCourse(first, given);
  await academy.giveCourse(second, given);
  await academy.signInAsAdmin();
  // Wide enough for the filters beside the open student.
  await page.setViewportSize({ width: 1900, height: 1000 });
  await page.goto("/team");
  await menu(page, "Students").click();
  await expect(search(page)).toBeVisible({ timeout: 60_000 });

  await search(page).pressSequentially(label, { delay: 40 });
  await expect.poll(() => addressOf(page)).toBe(`/students?q=${label}`);
  await course(page).click();
  await page.getByPlaceholder("Search courses...").fill(given.title);
  await page
    .getByRole("checkbox", { name: given.title })
    .check({ force: true });
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await choose(page, type, "Free");
  await choose(page, sort, "Name (A-Z)");
  const filters = `?q=${label}&course=${shortId(given.id)}&type=free&sort=name`;
  await expect.poll(() => addressOf(page)).toBe(`/students${filters}`);

  await test.step("one Back leaves the list after choices from its menus", async () => {
    await page.goBack();
    await expect(page).toHaveURL(/\/team/u);
    await page.goForward();
    await expect.poll(() => addressOf(page)).toBe(`/students${filters}`);
  });

  await openStudent(page, second.displayName);
  await expect(panel(page)).toBeVisible();
  const left = `/students/${second.username}${filters}`;
  await expect.poll(() => addressOf(page)).toBe(left);

  const asLeft = async (open: boolean) => {
    await expect(search(page)).toHaveValue(label, { timeout: 60_000 });
    await expect(course(page)).toHaveAccessibleName(
      `Course filter: ${given.title}`,
    );
    await expect(type(page)).toHaveAccessibleName("Student type: Free");
    await expect(sort(page)).toHaveAccessibleName("Sort students: Name (A-Z)");
    await expect(
      list(page).getByText(first.displayName, { exact: true }),
    ).toBeVisible();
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
    await menu(page, "Students").click();
    await asLeft(true);
    expect(addressOf(page)).toBe(left);
  });

  await test.step("pressing Students while there closes the student, not the filters", async () => {
    await menu(page, "Students").click();
    await asLeft(false);
    expect(addressOf(page)).toBe(`/students${filters}`);
  });

  await test.step("a choice made beside the open student stays after closing, and one Back leaves", async () => {
    await menu(page, "Team").click();
    await menu(page, "Students").click();
    await openStudent(page, second.displayName);
    await choose(page, sort, "Most Courses");
    await panel(page).click();
    await expect(panel(page)).toHaveCount(0);
    await expect
      .poll(() => addressOf(page))
      .toBe(`/students${filters.replace("sort=name", "sort=courses")}`);
    await page.goBack();
    await expect(page).toHaveURL(/\/team/u);
    await page.goForward();
    await expect(sort(page)).toHaveAccessibleName(
      "Sort students: Most Courses",
    );
  });

  await test.step("Reset leaves a clean address", async () => {
    await page
      .getByRole("button", { name: "Clear search and filters" })
      .click();
    await expect.poll(() => addressOf(page)).toBe("/students");
    await expect(search(page)).toHaveValue("");
    await expect(course(page)).toHaveAccessibleName("Course filter: Courses");
  });

  await test.step("a long course id still works, and an unknown value is left out", async () => {
    await page.goto(
      `/students?course=${given.id}&type=nonsense&sort=nonsense&q=${label}`,
    );
    await expect(course(page)).toHaveAccessibleName(
      `Course filter: ${given.title}`,
      { timeout: 60_000 },
    );
    await expect(type(page)).toHaveAccessibleName("Student type: All students");
    await expect(sort(page)).toHaveAccessibleName(
      "Sort students: Recently Joined",
    );
    await expect(
      list(page).getByText(first.displayName, { exact: true }),
    ).toBeVisible();
    await page.goto(`/students?status=active&q=${label}`);
    await expect(type(page)).toHaveAccessibleName(
      "Student type: All students",
      {
        timeout: 60_000,
      },
    );
    for (const learner of [first, second])
      await expect(
        list(page).getByText(learner.displayName, { exact: true }),
      ).toBeVisible();
    await page.goto("/students?course=nonsense");
    await expect(course(page)).toHaveAccessibleName("Course filter: Courses", {
      timeout: 60_000,
    });
  });
});

test("a course card's Manage Students opens the list of that course", async ({
  page,
  academy,
}) => {
  const label = `card${Date.now().toString(36)}`;
  const given = await academy.createCourse({ title: `Course ${label}` });
  const learner = await academy.createLearner(label);
  await academy.giveCourse(learner, given);
  await academy.signInAsAdmin();
  await page.goto("/courses");
  await page
    .getByRole("searchbox", { name: "Search courses" })
    .fill(given.title, { timeout: 60_000 });
  await page
    .getByRole("button", { name: `Actions for ${given.title}` })
    .click();
  await page.getByRole("menuitem", { name: "Manage Students" }).click();
  await expect
    .poll(() => addressOf(page))
    .toBe(`/students?course=${shortId(given.id)}`);
  await expect(course(page)).toHaveAccessibleName(
    `Course filter: ${given.title}`,
  );
  await expect(
    list(page).getByText(learner.displayName, { exact: true }),
  ).toBeVisible();
});

test("filtering the list beside Add student, or leaving for another page, does not lose what was typed", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1900, height: 1000 });
  await page.goto("/students?student=new");
  const email = page.getByRole("textbox", { name: "Email" });
  await email.fill("half@typed.test", { timeout: 60_000 });
  await choose(page, type, "Paid");
  await choose(page, sort, "Name (A-Z)");
  await expect
    .poll(() => addressOf(page))
    .toBe("/students?student=new&type=paid&sort=name");
  await expect(email).toHaveValue("half@typed.test");
  await menu(page, "Team").click();
  await expect(page).toHaveURL(/\/team/u);
  await menu(page, "Students").click();
  await page.getByRole("button", { name: "Add student" }).first().click();
  await expect(email).toHaveValue("half@typed.test");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("filters survive a reload, Back closes the student then leaves, and the menu comes back to them", async ({
    page,
    academy,
  }) => {
    const label = `phone${Date.now().toString(36)}`;
    const given = await academy.createCourse({ title: `Course ${label}` });
    const learner = await academy.createLearner(label);
    await academy.giveCourse(learner, given);
    await academy.signInAsAdmin();
    const go = async (name: string) => {
      const bar = page.getByRole("navigation", { name: /mobile navigation/u });
      await expect(bar).toBeVisible({ timeout: 60_000 });
      const inBar = bar.getByRole("link", { name, exact: true });
      if (await inBar.count()) return inBar.click();
      await page.getByRole("button", { name: /^You/u }).click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    };
    await page.goto("/team");
    await go("Students");
    await search(page).fill(label);
    await expect.poll(() => addressOf(page)).toBe(`/students?q=${label}`);
    const filtersButton = page.getByRole("button", { name: /^Filters/u });
    await filtersButton.click();
    await choose(page, type, "Free");
    await choose(page, sort, "Name (A-Z)");
    const left = `/students?q=${label}&type=free&sort=name`;
    await expect.poll(() => addressOf(page)).toBe(left);
    await page.reload();
    await expect(search(page)).toHaveValue(label, { timeout: 60_000 });
    await filtersButton.click();
    await expect(type(page)).toHaveAccessibleName("Student type: Free");
    await expect(sort(page)).toHaveAccessibleName("Sort students: Name (A-Z)");
    await page.keyboard.press("Escape");

    await openStudent(page, learner.displayName);
    await expect(panel(page)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/students/${learner.username}`));
    await page.goBack();
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(() => addressOf(page)).toBe(left);
    await page.goBack();
    await expect(page).toHaveURL(/\/team/u);
    await go("Students");
    await expect(search(page)).toHaveValue(label);
    await expect.poll(() => addressOf(page)).toBe(left);
  });
});

test("the next account in the tab does not get the last one's students search", async ({
  page,
  academy,
}) => {
  const next = await academy.createLearner("nextstaff");
  await academy.signInAsAdmin();
  const role = await page.request.post(`${API}/team/roles`, {
    data: { name: `Role of ${next.username}`, permissions: ["student.read"] },
  });
  expect(role.ok(), await role.text()).toBe(true);
  const given = await page.request.put(
    `${API}/team/members/${next.userId}/roles`,
    { data: { roleIds: [(await role.json()).data.id] } },
  );
  expect(given.ok(), await given.text()).toBe(true);
  const left = "/students?q=private&type=paid&sort=name";
  await page.goto(left);
  await expect(search(page)).toHaveValue("private", { timeout: 60_000 });
  await menu(page, "Team").click();
  await expect(menu(page, "Students")).toHaveAttribute("href", left);

  await academy.signInAs(next);
  await page.evaluate(
    (id) => localStorage.setItem(`veolms-role-${id}`, "creator"),
    next.userId,
  );
  await page.goto("/courses");
  await expect(menu(page, "Students")).toHaveAttribute("href", "/students", {
    timeout: 60_000,
  });
  await menu(page, "Students").click();
  await expect(search(page)).toHaveValue("");
  // This role may not see payments, so it has no Student type to set.
  await expect(type(page)).toHaveCount(0);
  await expect(sort(page)).toHaveAccessibleName(
    "Sort students: Recently Joined",
  );
});

test("Add student closes by the menu, and does not come back after a student opened over it", async ({
  page,
  academy,
}) => {
  const learner = await academy.createLearner(`over${Date.now().toString(36)}`);
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  const left = `/students?q=${learner.username}`;
  await page.goto(left);
  const add = () =>
    page.getByRole("button", { name: "Add student" }).first().click();
  const email = page.getByRole("textbox", { name: "Email" });
  await expect(search(page)).toBeVisible({ timeout: 60_000 });

  await add();
  await expect(email).toBeVisible();
  await menu(page, "Students").click();
  await expect(email).toHaveCount(0);
  await expect.poll(() => addressOf(page)).toBe(left);

  await add();
  await expect(email).toBeVisible();
  await openStudent(page, learner.displayName);
  await expect(page).toHaveURL(
    new RegExp(`/students/${learner.username}`, "u"),
  );
  await panel(page).click();
  await expect.poll(() => addressOf(page)).toBe(left);
  await expect(email).toHaveCount(0);
});
