/**
 * Support, Feedback and the learner's help pages stay as they were left:
 * after a reload, with Back and Forward, and after another section of the
 * menu. A report about a page never carries what was typed in its search.
 */
import type { Page } from "@playwright/test";

import { PORTS } from "./support/ports";
import { expect, test, type Academy } from "./support/test";

const API_URL = `http://127.0.0.1:${PORTS.api}/v1`;

async function send(page: Page, data: Record<string, unknown>) {
  const sent = await page.request.post(`${API_URL}/support/tickets`, { data });
  expect(sent.status()).toBe(201);
  const { data: ticket } = (await sent.json()) as { data: { id: string } };
  return ticket.id;
}

/** A learner's reports and feedback, then the team's side of the app. */
async function openTheQueue(
  page: Page,
  academy: Academy,
  problem = "Remember the lagging video",
) {
  await academy.signedInLearner("remembered");
  const lag = await send(page, {
    kind: "problem",
    category: "video",
    content: problem,
  });
  await send(page, {
    kind: "problem",
    category: "payment",
    content: "Remember the double payment",
  });
  const theme = await send(page, {
    kind: "feedback",
    category: "idea",
    content: "Remember the dark theme",
    rating: 5,
  });
  await page.context().clearCookies();
  await academy.signInAsAdmin();
  return { lag, theme };
}

const menu = (page: Page, name: string) =>
  page
    .getByRole("complementary", { name: "Creator navigation" })
    .getByRole("link", { name, exact: true })
    .click();
const title = (page: Page, name: string) =>
  expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
/** The filter's own button; the rows have a "Status: Open" of their own. */
const filter = (page: Page, name: string) =>
  page.getByRole("button", {
    name: new RegExp(`^${name === "Sort by" ? name : `${name} filter`}: `, "u"),
  });

async function choose(
  page: Page,
  name: string,
  options: string[],
  exclude = false,
) {
  await filter(page, name).click();
  const window = page.getByRole("dialog");
  if (exclude)
    await window.getByRole("switch", { name: "Exclude selected" }).click();
  for (const option of options)
    await window.getByText(option, { exact: true }).click();
  await window.getByRole("button", { name: "Done" }).click();
  await expect(window).toHaveCount(0);
}

async function oldestFirst(page: Page) {
  await filter(page, "Sort by").click();
  await page.getByText("Oldest first", { exact: true }).last().click();
}

/**
 * The same check after each way of leaving and coming back. The checks are
 * soft: one run names everything that was lost, not only the first.
 */
async function staysAfter(
  page: Page,
  section: { name: string; away: string },
  asLeft: () => Promise<void>,
) {
  test.slow();
  await test.step("as it was set", asLeft);
  await test.step("after Back and Forward", async () => {
    await menu(page, section.away);
    await title(page, section.away);
    await page.goBack();
    await title(page, section.name);
    await asLeft();
    await page.goForward();
    await title(page, section.away);
  });
  await test.step("after the menu", async () => {
    await menu(page, section.name);
    await title(page, section.name);
    await asLeft();
    await page.goBack();
    await title(page, section.away);
    await page.goForward();
    await title(page, section.name);
    await asLeft();
  });
  await test.step("after a reload", async () => {
    await page.reload();
    await asLeft();
  });
}

test("Support keeps its filters, search, order and open report", async ({
  page,
  academy,
}) => {
  // Wide enough for the filters beside an open report.
  await page.setViewportSize({ width: 1600, height: 900 });
  await openTheQueue(page, academy);
  await page.goto("/support-inbox");
  await choose(page, "Status", ["Waiting on student"]);
  await choose(page, "Assignee", ["Not assigned"], true);
  await choose(page, "Category", ["Payment or billing"], true);
  await oldestFirst(page);
  await page
    .getByRole("searchbox", { name: "Search reports" })
    .fill("Remember the");
  await page
    .getByRole("button", { name: /Remember the lagging video/u })
    .first()
    .click();

  await staysAfter(page, { name: "Support", away: "Feedback" }, async () => {
    await expect
      .soft(page.getByRole("searchbox", { name: "Search reports" }))
      .toHaveValue("Remember the");
    await expect.soft(filter(page, "Status")).toContainText("2 statuses");
    await expect
      .soft(filter(page, "Assignee"))
      .toContainText("Except Not assigned");
    await expect
      .soft(filter(page, "Category"))
      .toContainText("Except Payment or billing");
    await expect.soft(filter(page, "Sort by")).toContainText("Oldest");
    await expect
      .soft(
        page
          .locator('[aria-label="Report details"]')
          .getByRole("heading", { name: "Remember the lagging video" }),
      )
      .toBeVisible();
  });
});

test("Support with every status shown does not go back to the active ones", async ({
  page,
  academy,
}) => {
  const { lag } = await openTheQueue(
    page,
    academy,
    "Remember what is resolved",
  );
  const resolved = await page.request.patch(
    `${API_URL}/support/tickets/${lag}`,
    { data: { status: "resolved" } },
  );
  expect(resolved.status()).toBe(200);
  await page.goto("/support-inbox");
  // Opens on what is still to do; those three are taken off.
  await expect(filter(page, "Status")).toContainText("Active");
  await choose(page, "Status", ["Open", "In progress", "Waiting on student"]);

  await staysAfter(page, { name: "Support", away: "Feedback" }, async () => {
    await expect.soft(filter(page, "Status")).not.toContainText("Active");
    await expect
      .soft(page.getByRole("button", { name: /Remember what is resolved/u }))
      .toBeVisible();
  });
});

test("Feedback keeps its filters, search and order", async ({
  page,
  academy,
}) => {
  await openTheQueue(page, academy);
  await page.goto("/support-inbox/feedback");
  await choose(page, "Status", ["New"]);
  await choose(page, "Type", ["Idea or suggestion"]);
  await choose(page, "Rating", ["Terrible"], true);
  await oldestFirst(page);
  await page
    .getByRole("searchbox", { name: "Search feedback" })
    .fill("dark theme");

  await staysAfter(page, { name: "Feedback", away: "Support" }, async () => {
    await expect
      .soft(page.getByRole("searchbox", { name: "Search feedback" }))
      .toHaveValue("dark theme");
    await expect.soft(filter(page, "Status")).toContainText("New");
    await expect.soft(filter(page, "Type")).toContainText("Idea or suggestion");
    await expect.soft(filter(page, "Rating")).toContainText("Except Terrible");
    await expect.soft(filter(page, "Sort by")).toContainText("Oldest");
  });
});

test("a half-written team note waits as a team note until it is sent", async ({
  page,
  academy,
}) => {
  test.slow();
  const { lag } = await openTheQueue(page, academy, "Remember my note");
  await page.goto(`/support-inbox?ticket=${lag}`);
  const panel = page.locator('[aria-label="Report details"]');
  const note = panel.getByRole("textbox", { name: "Team note" });
  const asLeft = async () => {
    await expect(note).toContainText("Only for the team");
    await expect(panel.getByRole("tab", { name: "Team note" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  };
  await panel.getByRole("tab", { name: "Team note" }).click();
  await note.click();
  await page.keyboard.type("Only for the team");
  await asLeft();
  await page.reload();
  await asLeft();
  await menu(page, "Feedback");
  await title(page, "Feedback");
  await page.goBack();
  await asLeft();

  // It waits with its report and does not open it by itself.
  await page.goto("/support-inbox");
  const row = page.getByRole("button", { name: /Remember my note/u }).first();
  await expect(row).toBeVisible();
  await expect(panel.getByRole("heading")).toHaveCount(0);
  await expect(note).toHaveCount(0);
  await row.click();
  await asLeft();

  // Words added while it is on its way are not lost with it.
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route("**/support/tickets/*/messages*", async (route) => {
    await held;
    await route.continue();
  });
  await panel.getByRole("button", { name: "Add note" }).click();
  await expect(panel.getByRole("button", { name: "Sending…" })).toBeVisible();
  await note.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" and one more thing");
  letGo();
  await expect(panel.getByRole("button", { name: "Add note" })).toBeVisible();
  await expect(note).toContainText("and one more thing");
  await page.reload();
  await expect(note).toContainText("and one more thing");

  // Sent whole, it is not offered again.
  await panel.getByRole("button", { name: "Add note" }).click();
  await expect(panel.getByText(/and one more thing/u).first()).toBeVisible();
  await page.reload();
  await expect(
    panel.getByRole("textbox", { name: "Your reply" }),
  ).not.toContainText("one more thing");
});

test("a learner's unfinished report keeps what was chosen and written", async ({
  page,
  academy,
}) => {
  const learner = await academy.signedInLearner("unfinished");
  await page.goto("/support/new?type=problem");
  const chosen = page.getByRole("radio", { name: /Payment or billing/u });
  const words = page.locator("form").getByRole("textbox").first();
  await chosen.click();
  await words.click();
  await page.keyboard.type("I paid two times");
  const technical = page.getByRole("switch", {
    name: "Include technical details",
  });
  await technical.click();
  const asLeft = async () => {
    await expect.soft(chosen).toBeChecked();
    await expect.soft(words).toContainText("I paid two times");
    await expect.soft(technical).not.toBeChecked();
  };
  await test.step("as it was set", asLeft);
  await test.step("after Your reports and Back", async () => {
    await page.getByRole("tab", { name: "Your reports" }).click();
    await expect(page).toHaveURL(/\/support\/?$/u);
    await page.goBack();
    await asLeft();
    await page.getByRole("tab", { name: "Your reports" }).click();
    await expect(page).toHaveURL(/\/support\/?$/u);
    await page.getByRole("tab", { name: "Report a problem" }).click();
    await asLeft();
  });
  await test.step("after a reload", async () => {
    await page.reload();
    await asLeft();
  });
  await test.step("never for somebody else on this browser", async () => {
    await academy.signedInLearner("somebody_else");
    await page.reload();
    await expect(chosen).not.toBeChecked();
    await expect(words).not.toContainText("I paid two times");
    await academy.signInAs(learner);
    await page.reload();
    await asLeft();
  });
  await test.step("not offered again once sent", async () => {
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(
      page.getByRole("heading", { name: "Report sent" }),
    ).toBeVisible();
    await page.reload();
    await expect(chosen).not.toBeChecked();
    await expect(words).not.toContainText("I paid two times");
    await expect(technical).toBeChecked();
  });
});

test("a learner's unfinished feedback keeps its rating and type", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("unfinished_feedback");
  await page.goto("/support/new?type=feedback");
  const face = page.getByRole("radio", { name: "Good" });
  const type = page.getByRole("radio", { name: "Something I like" });
  await face.click();
  await type.click();
  const asLeft = async () => {
    await expect.soft(face).toBeChecked();
    await expect.soft(type).toBeChecked();
  };
  await test.step("as it was set", asLeft);
  await test.step("after Your reports and Back", async () => {
    await page.getByRole("tab", { name: "Your reports" }).click();
    await expect(page).toHaveURL(/\/support\/?$/u);
    await page.goBack();
    await asLeft();
    await page.getByRole("tab", { name: "Your reports" }).click();
    await expect(page).toHaveURL(/\/support\/?$/u);
    await page.getByRole("tab", { name: "Send feedback" }).click();
    await asLeft();
  });
  await test.step("after a reload", async () => {
    await page.reload();
    await asLeft();
  });
});

test("a report names its page without what was searched there", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/students?q=private.person");
  await title(page, "Students");
  await page.getByRole("button", { name: /Open profile menu/u }).click();
  await page.getByRole("menuitem", { name: "Help and feedback" }).click();
  await page.getByRole("menuitem", { name: "Report a problem" }).click();
  await page.getByRole("radio", { name: /Something's broken/u }).click();
  await page.locator("form").getByRole("textbox").first().click();
  await page.keyboard.type("The list is empty");
  const request = page.waitForRequest(
    (sent) =>
      sent.method() === "POST" && sent.url().endsWith("/support/tickets"),
  );
  await page.getByRole("button", { name: "Submit" }).click();
  const body = (await request).postData() ?? "";
  expect(body).toContain("/students");
  expect(body).not.toContain("private.person");
});

// Emails, notifications and copied links already sent out are written so.
test("an old link with the whole report id still opens that report", async ({
  page,
  academy,
}) => {
  const { lag, theme } = await openTheQueue(page, academy);
  const added = await page.request.post(
    `${API_URL}/support/tickets/${lag}/messages`,
    { data: { content: "Look at this note", internal: true } },
  );
  expect(added.status()).toBe(201);
  const { data } = (await added.json()) as {
    data: { messages: { id: string; content: string }[] };
  };
  const note = data.messages.find(
    ({ content }) => content === "Look at this note",
  )!;
  const panel = page.locator('[aria-label="Report details"]');

  await page.goto(`/support-inbox?ticket=${lag}`);
  await expect(
    panel.getByRole("heading", { name: "Remember the lagging video" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    panel.getByRole("heading", { name: "Remember the lagging video" }),
  ).toBeVisible();

  await page.goto(`/support-inbox?ticket=${lag}&note=${note.id}`);
  await expect(panel.getByText("Look at this note").first()).toBeVisible();

  await page.goto(`/support-inbox/feedback?ticket=${theme}`);
  await expect(
    panel.getByRole("heading", { name: "Remember the dark theme" }),
  ).toBeVisible();
});
