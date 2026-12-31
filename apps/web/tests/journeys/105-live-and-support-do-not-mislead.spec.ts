/**
 * Live, Support and Feedback say what is so when something goes wrong: a
 * cancelled meeting offers no way in, the arrow keys stay on the switch they
 * are pressed on, a price too high is said at its field, and without a network
 * nothing waits unseen to go out later.
 */
import type { Page } from "@playwright/test";
import type {
  Meeting,
  WorkshopAdmin,
  WorkshopTimelineResponse,
} from "@veolms/contracts";

import { API } from "./support/chatFiles";
import { expect, test, type Academy } from "./support/test";

const OFFLINE = /^You are offline\./u;
const mark = (word: string) => `${word}${Date.now().toString(36)}`;
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });

async function create<Made>(page: Page, path: string, data: object) {
  const answer = await page.request.post(`${API}${path}`, { data });
  expect(answer.ok(), await answer.text()).toBe(true);
  return (await answer.json()).data as Made;
}
async function read<Found>(page: Page, path: string) {
  return (await (await page.request.get(`${API}${path}`)).json()).data as Found;
}
const plan = (page: Page, title: string) =>
  create<Meeting>(page, "/meetings", {
    title,
    timeZone: "Asia/Kolkata",
    startsAt: new Date(Date.now() + 48 * 60 * 60_000).toISOString(),
    durationMinutes: 60,
  });

/** Two learners' reports; the admin is signed in after it. */
async function twoReports(page: Page, academy: Academy) {
  await academy.signedInLearner("two_reports");
  const ids: string[] = [];
  for (const content of ["The older one", "The newer one"])
    ids.push(
      (
        await create<{ id: string }>(page, "/support/tickets", {
          kind: "problem",
          category: "bug",
          content: `${content} ${mark("r")}`,
        })
      ).id,
    );
  await page.context().clearCookies();
  await academy.signInAsAdmin();
  return { older: ids[0]!, newer: ids[1]! };
}

test("the page of a cancelled meeting only says that it is cancelled", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const { workshop } = await plan(page, mark("off"));
  await page.goto(`/workshops/${workshop.slug}`);
  await expect(button(page, /^Join/u).first()).toBeVisible({ timeout: 60_000 });
  await expect(button(page, /calendar/iu).first()).toBeVisible();

  await create(page, `/meetings/${workshop.id}/cancel`, {});
  await page.reload();
  await expect(page.getByText("This meeting was cancelled")).toBeVisible({
    timeout: 60_000,
  });
  await expect(button(page, /^(?:Join|Open)/u)).toHaveCount(0);
  await expect(button(page, /calendar/iu)).toHaveCount(0);
  await expect(page.getByText(/Join from here|^Starts/u)).toHaveCount(0);
});

test("the arrow keys move the switch between Reply and Team note, and step to the next report from the panel itself", async ({
  page,
  academy,
}) => {
  const { newer } = await twoReports(page, academy);
  await page.goto(`/support-inbox?ticket=${newer}`);
  const panel = page.locator('[aria-label="Report details"]');
  const tab = (name: string) => panel.getByRole("tab", { name });
  await expect(tab("Reply")).toBeVisible({ timeout: 60_000 });
  const opened = page.url();

  await tab("Reply").focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab("Team note")).toHaveAttribute("aria-selected", "true");
  await expect(tab("Team note")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(tab("Reply")).toHaveAttribute("aria-selected", "true");
  await expect(tab("Reply")).toBeFocused();
  expect(page.url()).toBe(opened);
  // Enter goes on in its box.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("textbox", { name: "Team note" })).toBeFocused();
  expect(page.url()).toBe(opened);

  // From the panel itself they still step through the list.
  await panel.locator("[data-side-panel]").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page).not.toHaveURL(opened);
  await expect(panel.getByText(/The older one/u).first()).toBeVisible();
});
