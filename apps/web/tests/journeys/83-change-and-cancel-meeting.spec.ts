/**
 * A meeting planned for later: whoever made it moves it to another time and
 * then calls it off. The guest hears of each once, and the link stops
 * working.
 */
import type { Page } from "@playwright/test";
import type { Meeting } from "@veolms/contracts";

import { PORTS } from "./support/ports";
import { expect, openSecondBrowser, test } from "./support/test";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Picks a day `daysAhead` from today at `hour`:00 in an open date field. */
async function pick(
  page: Page,
  field: "Starts at" | "Starts",
  daysAhead: number,
  hour: number,
) {
  await page
    .getByRole("button", { name: new RegExp(`^${field}:`, "u") })
    .click();
  const calendar = page.getByRole("dialog", { name: field, exact: true });
  const today = new Date();
  const day = new Date(today.getTime() + daysAhead * 24 * 60 * 60_000);
  // The calendar opens on the month of the day already chosen, or today's.
  const label = `${day.getDate()} ${MONTHS[day.getMonth()]} ${day.getFullYear()}`;
  const cell = calendar.getByRole("button", { name: label, exact: true });
  if ((await cell.count()) === 0) {
    await calendar.getByRole("button", { name: "Next month" }).click();
  }
  await cell.click();
  await calendar.getByRole("button", { name: `Hour ${hour}` }).click();
  await calendar.getByRole("button", { name: "Minute 00" }).click();
  await page.keyboard.press("Escape");
  await expect(calendar).toBeHidden();
}

test("a moved and then cancelled meeting tells its guest once each time", async ({
  page,
  academy,
  browser,
}) => {
  const guest = await academy.createLearner("meetguest");
  await academy.signInAsAdmin();

  await page.goto("/workshops");
  await page.getByRole("button", { name: "New meeting" }).first().click();
  await page.getByRole("textbox", { name: "Meeting name" }).fill("Design sync");
  await page.getByRole("radio", { name: "Schedule" }).click();
  await pick(page, "Starts at", 2, 11);
  await page.getByPlaceholder("Add people by name or email").fill(guest.email);
  await page
    .getByRole("button", { name: new RegExp(guest.email, "u") })
    .click();
  await page.getByRole("button", { name: "Schedule", exact: true }).click();

  await page.getByRole("button", { name: "Change meeting" }).click();
  await pick(page, "Starts", 4, 15);
  await expect(page.getByText(/guest still sees .*, 11:00/u)).toBeVisible();
  await page.getByRole("button", { name: "Save and tell 1 guest" }).click();
  await expect(
    page.getByRole("button", { name: "Change meeting" }),
  ).toBeVisible();
  const link = await page.getByText(/\/workshops\/.+\/live\//u).innerText();
  await academy.runNotifications();

  const theirs = await openSecondBrowser(browser, guest);
  const guestPage = theirs.page;
  await guestPage.goto("/notifications");
  await expect(
    guestPage.getByText("Meeting time changed", { exact: true }),
  ).toHaveCount(1);
  await expect(
    guestPage.getByText(/Design sync now starts .*3:00/u),
  ).toBeVisible();

  await page.getByRole("button", { name: "Cancel meeting" }).click();
  const question = page.getByRole("alertdialog", {
    name: "Cancel Design sync?",
  });
  await expect(question).toContainText("The guest is told once");
  await question.getByRole("button", { name: "Cancel meeting" }).click();
  await expect(page.getByText("Meeting cancelled.")).toBeVisible();
  // The panel is gone, not left open on a meeting that is off.
  await expect(
    page.getByRole("complementary", { name: "Meeting details" }),
  ).toBeHidden();
  await expect(page.getByRole("button", { name: "Design sync" })).toHaveCount(
    0,
  );
  await academy.runNotifications();

  await guestPage.goto("/notifications");
  await expect(
    guestPage.getByText("Meeting cancelled", { exact: true }),
  ).toHaveCount(1);
  await guestPage.goto(new URL(link).pathname);
  await expect(
    guestPage.getByText("This meeting was cancelled."),
  ).toBeVisible();
  await theirs.context.close();
});

test("a calendar opened as the form comes to rest stays open, and closes when the form scrolls on", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  // Low enough for the form to scroll.
  await page.setViewportSize({ width: 1440, height: 420 });
  await page.goto("/workshops");
  await page.getByRole("button", { name: "New meeting" }).first().click();
  await page.getByRole("button", { name: /^When/u }).click();
  await page.getByRole("menuitem", { name: "On a day you pick" }).click();
  const starts = page.getByRole("button", { name: /^Day:/u });
  // Not while the panel still slides in.
  let last = "";
  await expect
    .poll(
      async () => {
        const before = last;
        last = JSON.stringify(await starts.boundingBox());
        return last === before;
      },
      { intervals: [300] },
    )
    .toBe(true);
  /** Scrolls the form by `distance`, and then presses the field if asked. */
  const scrollForm = (distance: number, press: boolean) =>
    starts.evaluate(
      (button: HTMLElement, options) => {
        let form = button.parentElement!;
        while (
          form.scrollHeight <= form.clientHeight ||
          getComputedStyle(form).overflowY !== "auto"
        ) {
          form = form.parentElement!;
        }
        const before = form.scrollTop;
        form.scrollTop +=
          before >= options.distance ? -options.distance : options.distance;
        if (options.press) button.click();
        return form.scrollTop !== before;
      },
      { distance, press },
    );
  // The form's last scroll is told only after the press.
  expect(await scrollForm(1, true)).toBe(true);
  const calendar = page.getByRole("dialog", { name: "Day", exact: true });
  await expect(calendar).toBeVisible();
  // Long enough for that scroll to have been told.
  await page.waitForTimeout(500);
  await expect(calendar).toBeVisible();

  expect(await scrollForm(40, false)).toBe(true);
  await expect(calendar).toHaveCount(0);
});

/** Plans a meeting and opens it in the panel. */
async function openMeeting(page: Page, title: string, startsAt: Date) {
  await page.setViewportSize({ width: 1440, height: 900 });
  const made = await page.request.post(
    `http://127.0.0.1:${PORTS.api}/v1/meetings`,
    {
      data: {
        title,
        startsAt: startsAt.toISOString(),
        timeZone: "Asia/Kolkata",
      },
    },
  );
  expect(made.ok(), await made.text()).toBe(true);
  await page.goto("/workshops");
  await page.getByRole("tab", { name: /^Meetings/u }).click();
  await page.getByRole("button", { name: title }).first().click();
  await expect(
    page.getByRole("button", { name: "Change meeting" }),
  ).toBeVisible();
  return ((await made.json()).data as Meeting).workshop.id;
}

/** Plans a meeting and opens it in the panel, on its change form. */
async function openChangeForm(page: Page, title: string, startsAt: Date) {
  await openMeeting(page, title, startsAt);
  await page.getByRole("button", { name: "Change meeting" }).click();
}

test("Cancel asks before changes to a meeting are lost, and a save locks the form", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await openChangeForm(
    page,
    "Asks first",
    new Date(Date.now() + 2 * 24 * 60 * 60_000),
  );
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  const change = page.getByRole("button", { name: "Change meeting" });
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  const question = page.getByRole("dialog", { name: "Leave without saving?" });

  // Nothing changed: nothing to ask.
  await cancel.click();
  await change.click();

  await name.fill("Asks first, renamed");
  await cancel.click();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(question).toBeHidden();
  await expect(name).toHaveValue("Asks first, renamed");
  await cancel.click();
  await question.getByRole("button", { name: "Leave" }).click();
  await change.click();
  await expect(name).toHaveValue("Asks first");

  // While it is saved nothing can be typed that would be thrown away.
  let letGo = () => {};
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  await page.route(/\/v1\/meetings\/[^/]+$/u, async (route) => {
    if (route.request().method() === "PATCH") await held;
    await route.fallback();
  });
  await name.fill("Saved name");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(name).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Starts:/u })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Duration/u })).toBeDisabled();
  letGo();
  await expect(change).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Saved name", level: 2 }),
  ).toBeVisible();
});

test("a meeting that starts while its form is open has no time to change", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await openChangeForm(page, "Starts soon", new Date(Date.now() + 25_000));
  const starts = page.getByRole("button", { name: /^Starts:/u });
  await expect(starts).toBeVisible();
  await expect(starts).toBeHidden({ timeout: 45_000 });
  await expect(
    page.getByRole("textbox", { name: "Name", exact: true }),
  ).toBeVisible();
});

test("leaving asks while a new length is still being saved, though the meeting starts meanwhile", async ({
  page,
  academy,
}) => {
  test.setTimeout(180_000);
  await academy.signInAsAdmin();
  await openChangeForm(page, "Starts mid-save", new Date(Date.now() + 40_000));
  let letGo = () => {};
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  await page.route(/\/v1\/meetings\/[^/]+$/u, async (route) => {
    if (route.request().method() === "PATCH") await held;
    await route.fallback();
  });
  await page.getByRole("button", { name: /^Duration/u }).click();
  await page.getByRole("option", { name: "2 hours", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saving…" })).toBeVisible();

  await expect(page.getByRole("button", { name: /^Starts:/u })).toBeHidden({
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "Close panel" }).click();
  const question = page.getByRole("dialog", { name: "Still saving" });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Stay" }).click();
  letGo();
});

test("a new length that was not saved before the meeting started says so", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await openChangeForm(page, "Starts unsaved", new Date(Date.now() + 40_000));
  await page.getByRole("button", { name: /^Duration/u }).click();
  await page.getByRole("option", { name: "2 hours", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Starts:/u })).toBeHidden({
    timeout: 60_000,
  });
  await expect(
    page.getByText("This meeting has started, so its time can't change."),
  ).toBeVisible();
});

test("a time changed elsewhere shows in the open form, and saving a new name leaves it", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const id = await openMeeting(
    page,
    "Moved elsewhere",
    new Date(Date.now() + 2 * 24 * 60 * 60_000),
  );
  const address = `http://127.0.0.1:${PORTS.api}/v1/meetings/${id}`;
  const change = page.getByRole("button", { name: "Change meeting" });
  const length = async () => {
    const { workshop } = (await (await page.request.get(address)).json())
      .data as Meeting;
    const [session] = workshop.sessions;
    return (
      (Date.parse(session!.endsAt) - Date.parse(session!.startsAt)) / 60_000
    );
  };
  // Another tab, while this one still shows the old length.
  const moved = await page.request.patch(address, {
    data: { durationMinutes: 120 },
  });
  expect(moved.ok(), await moved.text()).toBe(true);

  await change.click();
  await expect(
    page.getByRole("button", { name: /^Duration.*2 hours/u }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Moved and renamed");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(change).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Moved and renamed", level: 2 }),
  ).toBeVisible();
  expect(await length()).toBe(120);
});

test("a length put back by hand does not undo the one set elsewhere", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const id = await openMeeting(
    page,
    "Put back",
    new Date(Date.now() + 2 * 24 * 60 * 60_000),
  );
  const address = `http://127.0.0.1:${PORTS.api}/v1/meetings/${id}`;
  // The form asks for the meeting again as it opens: that answer is slow.
  let letGo = () => {};
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  await page.route(/\/v1\/meetings\/[^/]+$/u, async (route) => {
    if (route.request().method() === "GET") await held;
    await route.fallback();
  });
  await page.getByRole("button", { name: "Change meeting" }).click();
  const duration = page.getByRole("button", { name: /^Duration/u });
  for (const length of ["2 hours", "1 hour"]) {
    await duration.click();
    await page.getByRole("option", { name: length, exact: true }).click();
  }
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Put back ");
  await name.blur();
  await expect(page.getByText("Nothing has changed yet.")).toBeVisible();

  const moved = await page.request.patch(address, {
    data: { durationMinutes: 180, title: "Renamed elsewhere" },
  });
  expect(moved.ok(), await moved.text()).toBe(true);
  letGo();
  await expect(
    page.getByRole("button", { name: /^Duration.*3 hours/u }),
  ).toBeVisible();
  await expect(name).toHaveValue("Renamed elsewhere");
});
