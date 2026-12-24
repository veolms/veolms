/**
 * A meeting planned for later: whoever made it moves it to another time and
 * then calls it off. The guest hears of each once, and the link stops
 * working.
 */
import type { Page } from "@playwright/test";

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
