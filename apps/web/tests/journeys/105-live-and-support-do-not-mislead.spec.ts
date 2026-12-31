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

test("a price or a number of seats that cannot be is said at its field", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const made = await create<WorkshopAdmin>(page, "/workshops/admin", {
    title: mark("price"),
    sessions: [],
  });
  await page.goto(`/workshops/${made.id}/edit?kind=workshops&tab=edit`);
  await button(page, /^More options/u).click({ timeout: 60_000 });
  await page.getByRole("switch", { name: "Learners pay for it" }).click();
  const field = (label: RegExp) =>
    page.locator("label").filter({ has: page.getByLabel(label) });
  const price = field(/^Price/u);
  const seats = field(/^Seats/u);
  const save = (rupees: string, places = "") =>
    test.step(`${rupees} rupees, ${places || "no"} seats`, async () => {
      await price.getByRole("spinbutton").fill(rupees);
      await seats.getByRole("spinbutton").fill(places);
      await button(page, "Save").click();
    });

  await save("100000000");
  await expect(price).toContainText("The highest price is ₹5,00,000");
  await save("0.001");
  await expect(price).toContainText("The lowest price is ₹1");
  await save("1.234");
  await expect(price).toContainText("No more than two decimals");
  await save("499", "1000000000");
  await expect(seats).toContainText("Up to 1,00,000 seats");
  await save("499", "0");
  await expect(seats).toContainText("1 or more");
  const saved = () => read<WorkshopAdmin>(page, `/workshops/admin/${made.id}`);
  expect((await saved()).priceMinor).toBeNull();
  await save("500000", "100000");
  await expect
    .poll(saved)
    .toMatchObject({ priceMinor: 50_000_000, capacity: 100_000 });
});

test("without a network a meeting is not made or changed later, and its forms can be left", async ({
  page,
  context,
  academy,
}) => {
  await academy.signInAsAdmin();
  const title = mark("off");
  const { workshop } = await plan(page, title);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && /\/meetings/u.test(request.url()))
      writes.push(request.url());
  });

  await page.goto("/workshops?meeting=new");
  const name = page.getByLabel("Name (optional)");
  await name.fill(`${title} new`, { timeout: 60_000 });
  await context.setOffline(true);
  await button(page, "Create and get link").click();
  await expect(page.getByRole("alert").getByText(OFFLINE)).toBeVisible();
  await expect(name).toHaveValue(`${title} new`);
  await button(page, "Cancel").click();
  await expect(name).toBeHidden();
  await context.setOffline(false);

  await page.goto(`/workshops?meeting=${workshop.id}`);
  await button(page, "More for this meeting").click({ timeout: 60_000 });
  await page.getByRole("menuitem", { name: "Change name or time" }).click();
  const change = page.getByRole("dialog", { name: "Change meeting" });
  await change.getByLabel("Name", { exact: true }).fill(`${title} moved`);
  await context.setOffline(true);
  await change.getByRole("button", { name: "Save", exact: true }).click();
  await expect(change.getByText(OFFLINE)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(change).toBeHidden();

  await button(page, /^Who can join/u).click();
  await page.getByRole("menuitem", { name: "Only people I add" }).click();
  await expect(page.getByRole("status").getByText(OFFLINE)).toBeVisible();

  // Back online, nothing that was given up goes out by itself.
  await context.setOffline(false);
  await page.waitForTimeout(2_000);
  expect(writes).toEqual([]);
  const list = await read<WorkshopTimelineResponse>(
    page,
    `/workshops/admin/timeline?kind=meeting&search=${title}`,
  );
  expect(list.items.map((item) => item.title)).toEqual([title]);
});

test("without a network an answer and a new status say so and are not sent later", async ({
  page,
  context,
  academy,
}) => {
  const { newer } = await twoReports(page, academy);
  const writes: string[] = [];
  await page.goto(`/support-inbox?ticket=${newer}`);
  const panel = page.locator('[aria-label="Report details"]');
  await panel.getByRole("tab", { name: "Reply" }).click({ timeout: 60_000 });
  const box = panel.getByRole("textbox", { name: "Your reply" });
  await box.click();
  await page.keyboard.type("Not lost");
  page.on("request", (request) => {
    if (request.method() !== "GET" && /\/support/u.test(request.url()))
      writes.push(request.url());
  });
  await context.setOffline(true);
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(panel.getByRole("alert").getByText(OFFLINE)).toBeVisible();
  await expect(box).toContainText("Not lost");

  await panel.getByRole("button", { name: /^Status/u }).click();
  await page.getByRole("option", { name: /In progress/u }).click();
  await expect(page.getByRole("status").getByText(OFFLINE)).toBeVisible();
  await context.setOffline(false);
  await page.waitForTimeout(2_000);
  expect(writes).toEqual([]);
  await expect(
    panel.getByRole("button", { name: "Status: Open" }),
  ).toBeVisible();

  // Once it is back, the same press sends it.
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText(/^Sent to /u)).toBeVisible();
});

test("a search too long and an address that names nothing are no fault of ours", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const ours = page.getByText(/Something went wrong/u);
  const long = "word ".repeat(80);
  await page.goto("/workshops");
  await page
    .getByRole("searchbox", { name: "Search meetings" })
    .fill(long, { timeout: 60_000 });
  await expect(page.getByText("Nothing found in Meetings")).toBeVisible();
  await expect(ours).toHaveCount(0);
  await page.goto("/support-inbox");
  await page
    .getByRole("searchbox", { name: "Search reports" })
    .fill(long, { timeout: 60_000 });
  await expect(page.getByText("No report matches")).toBeVisible();
  await expect(ours).toHaveCount(0);

  for (const [address, subject] of [
    ["/workshops?meeting=abc", "this meeting"],
    ["/workshops/abc/edit?kind=workshops", "this workshop"],
    ["/support-inbox?ticket=abc", "this report"],
    ["/support-inbox/feedback?ticket=abc", "this feedback"],
  ]) {
    await test.step(address!, async () => {
      await page.goto(address!);
      await expect(
        page.getByText(new RegExp(`We couldn.t find ${subject}`, "u")),
      ).toBeVisible({ timeout: 60_000 });
      await expect(ours).toHaveCount(0);
      await expect(button(page, "Try again")).toHaveCount(0);
    });
  }
});
