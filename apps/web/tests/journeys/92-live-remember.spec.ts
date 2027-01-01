/**
 * The staff Live page keeps Meetings or Workshops, the status of each, the
 * search, the open workshop or meeting and its own part: over a reload, Back and
 * Forward, a visit to another section by the menu, and not for another account.
 */
import type { Page } from "@playwright/test";

import { shortId } from "../../src/components/addressIds";
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

const tab = (page: Page, list: string, name: string) =>
  page
    .getByRole("tablist", { name: list })
    .getByRole("tab", { name: new RegExp(`^${name}`, "u") });
const kind = (page: Page, name: string) =>
  tab(page, "Meetings or workshops", name);
const status = (page: Page, chosen: string | RegExp = /^Status filter/u) =>
  page.getByRole("button", {
    name: typeof chosen === "string" ? `Status filter: ${chosen}` : chosen,
  });
async function pickStatus(page: Page, ...names: string[]) {
  await status(page).click();
  for (const name of names)
    // The row, not the hidden box.
    await page
      .locator("label")
      .filter({
        has: page.getByRole("checkbox", { name: new RegExp(`^${name}`, "u") }),
      })
      .click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
}
const part = (page: Page, name: string) => tab(page, "Sections", name);
const search = (page: Page, what = "workshops") =>
  page.getByRole("searchbox", { name: `Search ${what}` });
const row = (page: Page, title: string) =>
  page.getByRole("button", { name: title, exact: true });
const menu = (page: Page, name: string) =>
  page.getByRole("link", { name, exact: true }).first();
const panel = (page: Page) => page.getByRole("button", { name: "Close panel" });
const addressOf = (page: Page) => {
  const { pathname, search: query } = new URL(page.url());
  return `${pathname}${query}`;
};

/** The path and the names in the address, whatever their order. */
const sortedAddress = (page: Page) => {
  const { pathname, searchParams } = new URL(page.url());
  searchParams.sort();
  return `${pathname}?${searchParams}`;
};

async function create(page: Page, path: string, data: object) {
  const response = await page.request.post(`${API}${path}`, { data });
  expect(response.ok(), await response.text()).toBe(true);
  const made = (await response.json()).data;
  // A meeting comes wrapped with its workshop.
  return (made.workshop ?? made).id as string;
}

const draft = (page: Page, title: string) =>
  create(page, "/workshops/admin", {
    title,
    summary: "A live session.",
    sessions: [],
  });

/** One that is called off. */
async function cancelled(page: Page, title: string) {
  const startsAt = new Date(Date.now() + 5 * 24 * 60 * 60_000);
  const id = await create(page, "/workshops/admin", {
    title,
    summary: "A live session.",
    sessions: [
      {
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
        timeZone: "Asia/Kolkata",
        delivery: "live",
      },
    ],
  });
  for (const [step, data] of [
    ["publish", { announce: false }],
    ["cancel", { reason: "Not this week", refundPaid: false }],
  ] as const) {
    const answer = await page.request.post(
      `${API}/workshops/admin/${id}/${step}`,
      { data },
    );
    expect(answer.ok(), await answer.text()).toBe(true);
  }
}

test("Workshops, their status, a search and an open workshop with its part survive a reload, Back and Forward, and another section", async ({
  page,
  academy,
}) => {
  const label = `live${Date.now().toString(36)}`;
  await academy.signInAsAdmin();
  const id = await draft(page, `${label} one`);
  await draft(page, `${label} two`);
  await cancelled(page, `${label} off`);
  // Wide enough for the list beside the open workshop.
  await page.setViewportSize({ width: 1900, height: 1000 });
  await page.goto("/team");
  await menu(page, "Live").click();
  await kind(page, "Workshops").click({ timeout: 60_000 });
  await pickStatus(page, "Draft", "Cancelled");
  await search(page).pressSequentially(label, { delay: 40 });
  const filters = `?kind=workshops&status=draft.cancelled&q=${label}`;
  await expect.poll(() => addressOf(page)).toBe(`/workshops${filters}`);

  await row(page, `${label} one`).click();
  const open = `/workshops/${id}/edit${filters}`;
  await expect.poll(() => addressOf(page)).toBe(open);
  await part(page, "People").click();
  const left = `${open}&tab=people`;
  await expect.poll(() => addressOf(page)).toBe(left);

  const asLeft = async (item: boolean) => {
    await expect(search(page)).toHaveValue(label, { timeout: 60_000 });
    await expect(kind(page, "Workshops")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(status(page, "2 statuses")).toBeVisible();
    await expect(row(page, `${label} off`)).toBeVisible();
    await expect(row(page, `${label} two`)).toBeVisible();
    await expect(panel(page)).toHaveCount(item ? 1 : 0);
    if (item)
      await expect(part(page, "People")).toHaveAttribute(
        "aria-selected",
        "true",
      );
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
    await menu(page, "Live").click();
    await asLeft(true);
    expect(addressOf(page)).toBe(left);
  });

  await test.step("pressing Live while there closes the workshop, not the filters", async () => {
    await menu(page, "Live").click();
    await asLeft(false);
    await expect.poll(() => addressOf(page)).toBe(`/workshops${filters}`);
  });

  await test.step("a status changed beside the open workshop stays after closing, without the workshop's own part, and one Back leaves", async () => {
    await menu(page, "Team").click();
    await menu(page, "Live").click();
    await row(page, `${label} one`).click();
    await part(page, "People").click();
    // Untick one: the cancelled one leaves the list.
    await pickStatus(page, "Cancelled");
    await expect(row(page, `${label} off`)).toHaveCount(0);
    await panel(page).click();
    await expect(panel(page)).toHaveCount(0);
    const changed = `/workshops?kind=workshops&q=${label}&status=draft`;
    await expect.poll(() => sortedAddress(page)).toBe(changed);
    await page.goBack();
    await expect(page).toHaveURL(/\/team/u);
    await page.goForward();
    await expect.poll(() => sortedAddress(page)).toBe(changed);
    await page.goto(`/workshops${filters}`);
  });

  await test.step("Meetings have a status of their own, and the workshops' one comes back", async () => {
    await kind(page, "Meetings").click();
    await expect(status(page, "Status")).toBeVisible();
    await status(page).click();
    await expect(
      page.getByRole("checkbox", { name: /^Upcoming/u }),
    ).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /^Draft/u })).toHaveCount(
      0,
    );
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await kind(page, "Workshops").click();
    await asLeft(false);
  });

  await test.step("another workshop opens on Details, and closing keeps the list", async () => {
    await row(page, `${label} one`).click();
    await expect(part(page, "Details")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await panel(page).click();
    await asLeft(false);
  });

  await test.step("a saved link to a workshop closes to the workshops", async () => {
    await page.goto(`/workshops/${id}/edit`);
    await expect(panel(page)).toBeVisible({ timeout: 60_000 });
    await menu(page, "Live").click();
    await expect(panel(page)).toHaveCount(0);
    await expect(kind(page, "Workshops")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.goto(`/workshops/${id}/edit`);
    await panel(page).click({ timeout: 60_000 });
    await expect(kind(page, "Workshops")).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});

test("an open meeting and the meetings search come back, by a long link too", async ({
  page,
  academy,
}) => {
  const label = `meet${Date.now().toString(36)}`;
  await academy.signInAsAdmin();
  const id = await create(page, "/meetings", {
    title: label,
    timeZone: "Asia/Kolkata",
  });
  await page.setViewportSize({ width: 1900, height: 1000 });
  await page.goto("/workshops");
  await search(page, "meetings").fill(label, { timeout: 60_000 });
  await expect.poll(() => addressOf(page)).toBe(`/workshops?q=${label}`);
  await row(page, label).click();
  const left = `/workshops?q=${label}&meeting=${shortId(id)}`;
  await expect.poll(() => addressOf(page)).toBe(left);
  await page.reload();
  await expect(panel(page)).toBeVisible({ timeout: 60_000 });
  await menu(page, "Team").click();
  await expect(page).toHaveURL(/\/team/u);
  await menu(page, "Live").click();
  await expect(panel(page)).toBeVisible();
  await expect.poll(() => addressOf(page)).toBe(left);
  await menu(page, "Live").click();
  await expect(panel(page)).toHaveCount(0);

  await test.step("a search typed beside the open meeting stays after closing, and one Back leaves", async () => {
    await menu(page, "Team").click();
    await menu(page, "Live").click();
    await row(page, label).click();
    await search(page, "meetings").fill(label.slice(0, -1));
    const typed = `/workshops?q=${label.slice(0, -1)}`;
    // The meeting was opened before the search was typed: the names stand in
    // the order they were chosen.
    await expect
      .poll(() => sortedAddress(page))
      .toBe(`/workshops?meeting=${shortId(id)}&q=${label.slice(0, -1)}`);
    await panel(page).click();
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(() => addressOf(page)).toBe(typed);
    await page.goBack();
    await expect(page).toHaveURL(/\/team/u);
  });

  await page.goto(`/workshops?meeting=${id}`);
  await expect(panel(page)).toBeVisible({ timeout: 60_000 });
});

test("the search among a meeting's people comes back, and goes with the meeting", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const id = await create(page, "/meetings", {
    title: `people${Date.now().toString(36)}`,
    timeZone: "Asia/Kolkata",
  });
  const guests = await Promise.all(
    ["amber", "birch"].map((name) => academy.createLearner(name)),
  );
  const [found, other] = guests;
  const added = await page.request.post(`${API}/meetings/${id}/invite`, {
    data: { userIds: guests.map(({ userId }) => userId), notify: "app" },
  });
  expect(added.ok(), await added.text()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/workshops?meeting=${id}`);
  await part(page, "People").click({ timeout: 60_000 });
  const people = page.getByRole("tabpanel");
  const box = page.getByRole("searchbox", { name: "Search people" });
  const asTyped = async () => {
    await expect(box).toHaveValue(found!.displayName, { timeout: 60_000 });
    await expect(people.getByText(found!.displayName)).toBeVisible();
    await expect(people.getByText(other!.displayName)).toHaveCount(0);
  };
  await expect(people.getByText(other!.displayName)).toBeVisible();
  await box.fill(found!.displayName);
  await asTyped();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("pq"))
    .toBe(found!.displayName);
  await page.reload();
  await asTyped();
  await menu(page, "Team").click();
  await expect(page).toHaveURL(/\/team/u);
  await page.goBack();
  await asTyped();
  await page.goForward();
  // The address is Team's before its page is there.
  await expect(page.getByRole("heading", { name: "Team" })).toBeVisible();
  await menu(page, "Live").click();
  await asTyped();
  await panel(page).click();
  await expect.poll(() => addressOf(page)).not.toContain("pq=");
});

test("a meeting's new name, and why a workshop is cancelled, are there after a reload", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const title = `typed${Date.now().toString(36)}`;
  const startsAt = new Date(Date.now() + 2 * 24 * 60 * 60_000);
  const meeting = await create(page, "/meetings", {
    title,
    startsAt: startsAt.toISOString(),
    durationMinutes: 45,
    timeZone: "Asia/Kolkata",
  });
  const workshop = await create(page, "/workshops/admin", {
    title: `${title} workshop`,
    summary: "A live session.",
    sessions: [
      {
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
        timeZone: "Asia/Kolkata",
        delivery: "live",
      },
    ],
  });
  const published = await page.request.post(
    `${API}/workshops/admin/${workshop}/publish`,
    { data: { announce: false } },
  );
  expect(published.ok(), await published.text()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });

  await test.step("the meeting's window is open again with the new name", async () => {
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    const openChange = async () => {
      await page
        .getByRole("button", { name: "More for this meeting" })
        .click({ timeout: 60_000 });
      await page.getByRole("menuitem", { name: "Change name or time" }).click();
    };
    await page.goto(`/workshops?meeting=${meeting}`);
    await openChange();
    await name.fill(`${title} renamed`);
    await page.reload();
    await expect(name).toHaveValue(`${title} renamed`, { timeout: 60_000 });
    // Left on purpose, it is gone.
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Leave without saving?" })
      .getByRole("button", { name: "Leave" })
      .click();
    await expect(name).toHaveCount(0);
    await page.reload();
    await openChange();
    await expect(name).toHaveValue(title);
  });

  await test.step("the reason is there when Cancel workshop is opened again", async () => {
    const reason = page.getByRole("textbox", { name: "Why is it cancelled?" });
    const openCancel = async () => {
      await page
        .getByRole("button", { name: "More for this workshop" })
        .click({ timeout: 60_000 });
      await page.getByRole("menuitem", { name: "Cancel workshop" }).click();
    };
    await page.goto(`/workshops/${workshop}/edit`);
    await openCancel();
    await reason.fill("The host is unwell");
    await page.reload();
    await openCancel();
    await expect(reason).toHaveValue("The host is unwell");
    await page.getByRole("button", { name: "Keep it" }).click();
    await expect(reason).toHaveCount(0);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("filters survive a reload, Back closes the workshop then leaves, and the menu comes back to them", async ({
    page,
    academy,
  }) => {
    const label = `phone${Date.now().toString(36)}`;
    await academy.signInAsAdmin();
    const id = await draft(page, label);
    await cancelled(page, `${label} off`);
    const go = async (name: string) => {
      const bar = page.getByRole("navigation", { name: /mobile navigation/u });
      await expect(bar).toBeVisible({ timeout: 60_000 });
      const inBar = bar.getByRole("link", { name, exact: true });
      if (await inBar.count()) return inBar.click();
      await page.getByRole("button", { name: /^You/u }).click();
      await page.getByRole("menuitem", { name, exact: true }).click();
    };
    await page.goto("/team");
    await go("Live");
    await kind(page, "Workshops").click({ timeout: 60_000 });
    await pickStatus(page, "Draft");
    await search(page).fill(label);
    const left = `/workshops?kind=workshops&status=draft&q=${label}`;
    await expect.poll(() => addressOf(page)).toBe(left);

    await page.reload();
    await expect(search(page)).toHaveValue(label, { timeout: 60_000 });
    await expect(status(page, "Draft")).toBeVisible();
    await expect(row(page, `${label} off`)).toHaveCount(0);

    await row(page, label).click();
    await expect(panel(page)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/workshops/${id}/edit\\?`, "u"));
    await part(page, "People").click();
    await page.goBack();
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(() => addressOf(page)).toBe(left);
    await page.goBack();
    await expect(page).toHaveURL(/\/team/u);

    await go("Live");
    await expect(search(page)).toHaveValue(label);
    await expect.poll(() => addressOf(page)).toBe(left);
  });
});

test("the next account in the tab does not get the last one's Live filters", async ({
  page,
  academy,
}) => {
  const next = await academy.createLearner("nextstaff");
  await academy.signInAsAdmin();
  const role = await page.request.post(`${API}/team/roles`, {
    data: { name: `Role of ${next.username}`, permissions: ["workshop.read"] },
  });
  expect(role.ok(), await role.text()).toBe(true);
  const given = await page.request.put(
    `${API}/team/members/${next.userId}/roles`,
    { data: { roleIds: [(await role.json()).data.id] } },
  );
  expect(given.ok(), await given.text()).toBe(true);
  // An address of the page's old tabs: what is over is the status Ended now.
  const left = "/workshops?kind=workshops&status=past&q=private";
  await page.goto(left);
  await expect(status(page, "Ended")).toBeVisible({ timeout: 60_000 });
  await expect(search(page)).toHaveValue("private", { timeout: 60_000 });
  await menu(page, "Team").click();
  await expect(menu(page, "Live")).toHaveAttribute("href", left);

  await academy.signInAs(next);
  await page.evaluate(
    (id) => localStorage.setItem(`veolms-role-${id}`, "creator"),
    next.userId,
  );
  await page.goto("/courses");
  await expect(menu(page, "Live")).toHaveAttribute("href", "/workshops", {
    timeout: 60_000,
  });
  await menu(page, "Live").click();
  await expect(search(page, "meetings")).toHaveValue("");
  await expect(status(page, "Status")).toBeVisible();
});

test("a new workshop opens on its form, whatever part the address names", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/workshops/new?tab=attendance");
  await expect(page.getByLabel(/^Title/u)).toBeVisible({ timeout: 60_000 });
});
