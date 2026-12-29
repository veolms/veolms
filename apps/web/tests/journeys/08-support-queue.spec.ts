/**
 * Support as the team's queue, in the browser: a learner's report is
 * assigned with the Assignee picker, its status changed with the keyboard
 * (S, then a number), and an internal note edited, pinned and deleted from
 * its own actions. A refresh that fails says so rather than "nothing here",
 * and a report that is gone says so rather than showing what was read before.
 * The API's side is in apps/api/test/flows.
 */
import type { Page } from "@playwright/test";

import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const API_URL = `http://127.0.0.1:${PORTS.api}/v1`;

/** Saves a picture of the page when SUPPORT_SCREENSHOTS names a folder. */
async function snap(page: Page, name: string) {
  const folder = process.env.SUPPORT_SCREENSHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
}

test("staff assign a report, change its status and work its notes", async ({
  page,
  context,
  academy,
}) => {
  // A learner reports a problem.
  await academy.signedInLearner("reporter");
  const reported = await context.request.post(`${API_URL}/support/tickets`, {
    data: {
      kind: "problem",
      category: "video",
      content: "The video lags even with a good connection",
      pageLabel: "Settings",
    },
  });
  expect(reported.status()).toBe(201);
  const { data: ticket } = (await reported.json()) as {
    data: { id: string; number: number };
  };

  await context.clearCookies();
  await academy.signInAsAdmin();
  // A new report is assigned by itself; the picker is tried from nobody.
  const unassigned = await context.request.patch(
    `${API_URL}/support/tickets/${ticket.id}`,
    { data: { assigneeId: null } },
  );
  expect(unassigned.status()).toBe(200);
  await page.goto(`/support-inbox?ticket=${ticket.id}`);

  const panel = page.locator('[aria-label="Report details"]');
  const properties = panel.getByRole("region", { name: "Properties" });
  await expect(
    panel.getByRole("heading", {
      name: "The video lags even with a good connection",
    }),
  ).toBeVisible();
  await expect(panel.getByText(`#${ticket.number}`).first()).toBeVisible();

  // Assigned to oneself from the picker.
  await properties.getByRole("button", { name: "Assignee" }).click();
  await snap(page, "assignee-picker");
  await page
    .getByRole("option", { name: /\(you\)/u })
    .first()
    .click();
  await expect(
    properties.getByRole("button", { name: "Assignee" }),
  ).toContainText("Assigned to you");
  // What was done is folded away in History.
  await panel.getByRole("button", { name: /^History/u }).click();
  await expect(panel.getByText(/assigned this to themselves/u)).toBeVisible();

  // S opens Status; 2 picks "In progress".
  await page.keyboard.press("s");
  await expect(page.getByRole("listbox", { name: "Status" })).toBeVisible();
  await snap(page, "status-picker");
  await page.keyboard.press("2");
  await expect(
    properties.getByRole("button", { name: "Status" }),
  ).toContainText("In progress");
  await expect(panel.getByText(/changed status Open/u)).toBeVisible();

  // The row in the list carries the assignee.
  const row = page.getByRole("listitem").filter({
    has: page.getByRole("button", { name: /The video lags/u }),
  });
  await expect(
    row.getByRole("button", { name: /^Assignee: (?!Not assigned)/u }),
  ).toBeVisible();

  // An internal note: added, edited, pinned, then deleted.
  await panel.getByRole("tab", { name: "Team note" }).click();
  const editor = panel.getByRole("textbox", { name: "Team note" });
  await editor.click();
  await page.keyboard.type("Reproduced at 1.5x speed");
  await panel.getByRole("button", { name: "Add note" }).click();
  const note = panel.locator("li[id^=support-note-]").first();
  await expect(note).toContainText("Reproduced at 1.5x speed");

  await note.hover();
  await note.getByRole("button", { name: "Edit note" }).click();
  const noteEditor = note.getByRole("textbox", { name: "Edit note" });
  await noteEditor.fill("Reproduced at 1.5x speed on 1080p");
  await page.keyboard.press("Control+Enter");
  await expect(note).toContainText("on 1080p");
  await expect(note).toContainText(", edited");

  await note.hover();
  await note.getByRole("button", { name: "Pin to top" }).click();
  await expect(note).toContainText("Pinned");
  await snap(page, "activity");

  await note.hover();
  await note.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Delete note" }).click();
  await expect(note.getByRole("alertdialog")).toContainText("cannot be undone");
  await snap(page, "delete-confirm");
  await note.getByRole("button", { name: "Delete note" }).click();
  await expect(panel.getByText("on 1080p")).toHaveCount(0);
  await expect(panel.getByText(/deleted a note/u)).toBeVisible();

  // The "Assigned to me" filter lists it.
  await page.getByRole("button", { name: /Assignees/u }).click();
  await page.getByText("Assigned to me", { exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(row).toBeVisible();
  await snap(page, "list");
});

/** What coming back to the tab does: the page asks for its lists again. */
function comeBack(page: Page) {
  return page.evaluate(() => {
    window.dispatchEvent(new Event("visibilitychange"));
  });
}

const failed = (status: number, message: string) => ({
  status,
  json: { success: false, error: { code: "FAILED", message } },
});

test("an inbox with nothing to show says when its refresh failed", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/support-inbox");
  await page
    .getByRole("searchbox", { name: "Search reports" })
    .fill("nothing-is-called-this");
  const nothing = page.getByText("Nothing matches these filters.");
  await expect(nothing).toBeVisible({ timeout: 60_000 });

  const list = /\/v1\/support\/admin\/tickets\?/u;
  await page.route(list, (route) =>
    route.fulfill(failed(500, "The list could not be refreshed.")),
  );
  await comeBack(page);
  const again = page.getByRole("button", { name: "Try again" });
  await expect(again).toBeVisible();
  await expect(nothing).toBeHidden();

  await page.unroute(list);
  await again.click();
  await expect(nothing).toBeVisible();
});

test("a learner's report that has been removed is not shown from before", async ({
  page,
  context,
  academy,
}) => {
  await academy.signedInLearner("removed");
  const reported = await context.request.post(`${API_URL}/support/tickets`, {
    data: {
      kind: "problem",
      category: "video",
      content: "The sound is missing",
      pageLabel: "Settings",
    },
  });
  expect(reported.status()).toBe(201);
  const { data: ticket } = (await reported.json()) as { data: { id: string } };
  await page.goto(`/support/${ticket.id}`);
  const heading = page.getByRole("heading", { name: "The sound is missing" });
  await expect(heading).toBeVisible({ timeout: 60_000 });

  await page.route(`**/v1/support/tickets/${ticket.id}`, (route) =>
    route.fulfill(failed(404, "Not found.")),
  );
  await comeBack(page);
  await expect(page.getByText("We couldn’t find this")).toBeVisible();
  await expect(heading).toBeHidden();
});
