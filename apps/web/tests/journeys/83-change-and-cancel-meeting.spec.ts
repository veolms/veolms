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

/** Picks a day `daysAhead` from today, and `hour`:00 as its start. */
async function pick(page: Page, daysAhead: number, hour: number) {
  await page.getByRole("button", { name: /^Day:/u }).click();
  const calendar = page.getByRole("dialog", { name: "Day", exact: true });
  const today = new Date();
  const day = new Date(today.getTime() + daysAhead * 24 * 60 * 60_000);
  // The calendar opens on the month of the day already chosen, or today's.
  const label = `${day.getDate()} ${MONTHS[day.getMonth()]} ${day.getFullYear()}`;
  const cell = calendar.getByRole("button", { name: label, exact: true });
  if ((await cell.count()) === 0) {
    await calendar.getByRole("button", { name: "Next month" }).click();
  }
  await cell.click();
  await expect(calendar).toBeHidden();
  await starts(page).fill(`${hour}:00`);
}
const starts = (page: Page) => page.getByLabel("Starts", { exact: true });

/** An entry of the open meeting's own menu. */
async function menu(page: Page, entry: string) {
  // A window that just closed first takes back its step for the browser's
  // Back; pressed within that moment, the menu would go with it.
  // Over the page the panel has such a step itself.
  if ((page.viewportSize()?.width ?? 0) >= 1100)
    await page.waitForFunction(
      () => !window.history.state?.__veolmsOverlayHistoryEntry,
    );
  await page.getByRole("button", { name: "More for this meeting" }).click();
  await page.getByRole("menuitem", { name: entry }).click();
}
const openChange = (page: Page) => menu(page, "Change name or time");
const changeWindow = (page: Page) =>
  page.getByRole("dialog", { name: "Change meeting" });

async function pickLength(page: Page, length: string) {
  await page.getByRole("button", { name: /^Length/u }).click();
  await page.getByRole("menuitem", { name: length, exact: true }).click();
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
  await page.getByRole("textbox", { name: /^Name/u }).fill("Design sync");
  await page.getByRole("button", { name: /^When/u }).click();
  await page.getByRole("menuitem", { name: "On a day you pick" }).click();
  await pick(page, 2, 11);
  await page.getByRole("button", { name: "Add people" }).click();
  await page
    .getByRole("searchbox", { name: "Find people by name or email" })
    .fill(guest.email);
  await page
    .getByRole("checkbox", { name: new RegExp(guest.email, "u") })
    .check();
  await page.getByRole("button", { name: "Add 1", exact: true }).click();
  await page.getByRole("button", { name: "Schedule", exact: true }).click();

  await openChange(page);
  await pick(page, 4, 15);
  await expect(page.getByText(/guest still sees .*, 11:00/u)).toBeVisible();
  await page.getByRole("button", { name: "Save and tell 1" }).click();
  await expect(changeWindow(page)).toBeHidden();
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

  await menu(page, "Cancel meeting");
  const question = page.getByRole("dialog", { name: "Cancel this meeting?" });
  await expect(question).toContainText(/guest is told once/iu);
  await question.getByRole("button", { name: "Cancel meeting" }).click();
  await expect(page.getByText("Meeting cancelled")).toBeVisible();
  // The panel is gone, not left open on a meeting that is off.
  await expect(page.getByRole("button", { name: "Close panel" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Design sync" })).toHaveCount(
    0,
  );
  await academy.runNotifications();

  await guestPage.goto("/notifications");
  await expect(
    guestPage.getByText("Meeting cancelled", { exact: true }),
  ).toHaveCount(1);
  await guestPage.goto(new URL(`http://${link}`).pathname);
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
async function openMeeting(
  page: Page,
  title: string,
  startsAt: Date,
  width = 1440,
) {
  await page.setViewportSize({ width, height: 900 });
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
    page.getByRole("button", { name: "More for this meeting" }),
  ).toBeVisible();
  return ((await made.json()).data as Meeting).workshop.id;
}

/** Plans a meeting and opens it in the panel, on its change form. */
async function openChangeForm(
  page: Page,
  title: string,
  startsAt: Date,
  width?: number,
) {
  await openMeeting(page, title, startsAt, width);
  await openChange(page);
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
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  const question = page.getByRole("dialog", { name: "Leave without saving?" });

  // Nothing changed: nothing to ask.
  await cancel.click();
  await openChange(page);
  // Escape closes this window, and the meeting stays open.
  await expect(changeWindow(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(changeWindow(page)).toBeHidden();
  await openChange(page);

  await name.fill("Asks first, renamed");
  await cancel.click();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(question).toBeHidden();
  await expect(name).toHaveValue("Asks first, renamed");
  await cancel.click();
  await question.getByRole("button", { name: "Leave" }).click();
  await openChange(page);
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
  await expect(starts(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Length/u })).toBeDisabled();
  letGo();
  await expect(changeWindow(page)).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Saved name", level: 2 }),
  ).toBeVisible();
});

for (const width of [390, 800, 1100, 1440])
  test(`at ${width}, the question about a change that is not saved can be answered`, async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    await openChangeForm(
      page,
      `Asked at ${width}`,
      new Date(Date.now() + 2 * 24 * 60 * 60_000),
      width,
    );
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    const cancel = page.getByRole("button", { name: "Cancel", exact: true });
    const question = page.getByRole("dialog", {
      name: "Leave without saving?",
    });
    const stay = question.getByRole("button", { name: "Stay" });
    const kept = async () => {
      await expect(question).toBeHidden();
      await expect(changeWindow(page)).toBeVisible();
      await expect(name).toHaveValue("Not saved");
    };
    await name.fill("Not saved");

    // A click fails when something lies over the button.
    await cancel.click();
    await stay.click();
    await kept();
    await cancel.click();
    await expect(stay).toBeFocused();
    await page.keyboard.press("Escape");
    await kept();
    // The panel's own question comes over the open window too.
    await page.getByRole("button", { name: "Close panel" }).click();
    await stay.click();
    await kept();

    await cancel.click();
    await question.getByRole("button", { name: "Leave" }).click();
    await expect(changeWindow(page)).toBeHidden();
    await openChange(page);
    await expect(name).toHaveValue(`Asked at ${width}`);
  });

test("a meeting that starts while its form is open has no time to change", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await openChangeForm(page, "Starts soon", new Date(Date.now() + 25_000));
  await expect(starts(page)).toBeVisible();
  await expect(starts(page)).toBeHidden({ timeout: 45_000 });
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
  await pickLength(page, "2 hours");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saving…" })).toBeVisible();

  await expect(starts(page)).toBeHidden({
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
  await pickLength(page, "2 hours");
  await expect(starts(page)).toBeHidden({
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

  await openChange(page);
  await expect(
    page.getByRole("button", { name: /^Length.*2 hours/u }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Moved and renamed");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(changeWindow(page)).toBeHidden();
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
  await openChange(page);
  for (const length of ["2 hours", "1 hour"]) await pickLength(page, length);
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
    page.getByRole("button", { name: /^Length.*3 hours/u }),
  ).toBeVisible();
  await expect(name).toHaveValue("Renamed elsewhere");
});
