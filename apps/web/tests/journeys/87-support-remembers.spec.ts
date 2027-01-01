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
  const learner = await academy.signedInLearner("remembered");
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
  return { lag, theme, learner };
}

/** How many steps of the browser's history lie before this one. */
const steps = (page: Page) => page.evaluate(() => history.state.idx as number);

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 600;

/** Opens a section as a person does: the side menu, or the phone's. */
async function menu(page: Page, name: string) {
  if (!isPhone(page)) {
    await page
      .getByRole("complementary", { name: "Creator navigation" })
      .getByRole("link", { name, exact: true })
      .click();
    return;
  }
  const bar = page.getByRole("navigation", { name: /mobile navigation$/u });
  await expect(bar).toBeVisible();
  const inBar = bar.getByLabel(name, { exact: true });
  if (await inBar.count()) return inBar.click();
  await bar.getByRole("button", { name: /^You:/u }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}
const title = (page: Page, name: string) =>
  expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

/** The filter's own button; the rows have a "Status: Open" of their own. */
const filter = (page: Page, name: string) =>
  page.getByRole("button", {
    name: new RegExp(`^${name === "Sort by" ? name : `${name} filter`}:`, "u"),
  });
const allFilters = (page: Page) =>
  page.getByRole("button", { name: /^Filters/u });

async function choose(
  page: Page,
  name: string,
  options: string[],
  exclude = false,
) {
  if (isPhone(page)) await allFilters(page).click();
  await filter(page, name).click();
  const window = page.getByRole("dialog").last();
  if (exclude)
    await window.getByRole("switch", { name: "Exclude selected" }).click();
  for (const option of options)
    await window.getByText(option, { exact: true }).click();
  await window.getByRole("button", { name: "Done" }).click();
  // On a phone the window with all the filters is still there.
  await expect(page.getByRole("dialog")).toHaveCount(isPhone(page) ? 1 : 0);
  if (isPhone(page)) await closeFilters(page);
}

async function closeFilters(page: Page) {
  await page
    .getByRole("dialog")
    .last()
    .getByRole("button", { name: "Done" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/**
 * What the filters say; on a phone they are in their window. Opening one is a
 * step of its own for Back, which ends what Forward led to: before a Forward
 * a `glance` at the number on the button has to do.
 */
async function expectFilters(
  page: Page,
  said: Record<string, string>,
  glance = false,
) {
  if (isPhone(page) && glance) {
    await expect
      .soft(allFilters(page))
      .toHaveAccessibleName(`Filters, ${Object.keys(said).length} in use`);
    return;
  }
  if (isPhone(page)) await allFilters(page).click();
  for (const [name, text] of Object.entries(said))
    await expect
      .soft(filter(page, name))
      .toHaveAccessibleName(new RegExp(`: ${text}`, "u"));
  if (isPhone(page)) await closeFilters(page);
}

/**
 * The same check after each way of leaving and coming back. The checks are
 * soft: one run names everything that was lost, not only the first.
 */
async function staysAfter(
  page: Page,
  name: string,
  asLeft: (glance?: boolean) => Promise<void>,
) {
  test.slow();
  const away = "Students";
  await test.step("as it was set", () => asLeft());
  await test.step("after a reload", async () => {
    await page.reload();
    await asLeft();
  });
  await test.step("after Back", async () => {
    await menu(page, away);
    await title(page, away);
    await page.goBack();
    await title(page, name);
    await asLeft(true);
  });
  await test.step("after Forward and the menu", async () => {
    await page.goForward();
    await title(page, away);
    await menu(page, name);
    await title(page, name);
    await asLeft();
  });
  await test.step("after Back and Forward onto it", async () => {
    await page.goBack();
    await title(page, away);
    await page.goForward();
    await title(page, name);
    await asLeft();
  });
}

for (const [size, width] of [
  // Wide enough for the filters beside an open report.
  ["a laptop", 1600],
  ["a phone", 390],
] as const) {
  test(`Support on ${size} keeps its filters, search, order and open report`, async ({
    page,
    academy,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const { lag } = await openTheQueue(page, academy);
    // A new report has nobody: the filter below leaves those out.
    const team = await page.request.get(`${API_URL}/support/admin/team`);
    const { data } = (await team.json()) as {
      data: { members: { id: string }[] };
    };
    const given = await page.request.patch(
      `${API_URL}/support/tickets/${lag}`,
      { data: { assigneeId: data.members[0]!.id } },
    );
    expect(given.status()).toBe(200);
    await page.goto("/support-inbox");
    const search = page.getByRole("searchbox", { name: "Search reports" });
    const report = page
      .locator('[aria-label="Report details"]')
      .getByRole("heading", { name: "Remember the lagging video" });
    await choose(page, "Status", ["Waiting on student"]);
    await choose(page, "Assignee", ["Not assigned"], true);
    await choose(page, "Category", ["Payment or billing"], true);
    await choose(page, "Sort by", ["Oldest first"]);
    await search.fill("Remember the");
    await expect(page).toHaveURL(/[?&]q=Remember/u);
    const open = () =>
      page
        .getByRole("button", { name: /Remember the lagging video/u })
        .first()
        .click();
    const filtersAsLeft = async (glance?: boolean) => {
      await expect.soft(search).toHaveValue("Remember the");
      await expectFilters(
        page,
        {
          Status: "2 statuses",
          Assignee: "Except Not assigned",
          Category: "Except Payment or billing",
          "Sort by": "Oldest",
        },
        glance,
      );
    };
    if (isPhone(page)) {
      // The report covers a phone: Back closes it, and the list is as left.
      await open();
      await expect(report).toBeVisible();
      await page.reload();
      await expect(report).toBeVisible();
      await page.goBack();
      await expect(report).toHaveCount(0);
      await staysAfter(page, "Support", filtersAsLeft);
      return;
    }
    await open();
    await staysAfter(page, "Support", async (glance) => {
      await filtersAsLeft(glance);
      await expect.soft(report).toBeVisible();
    });
  });

  test(`Feedback on ${size} keeps its filters, search and order`, async ({
    page,
    academy,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    await openTheQueue(page, academy);
    await page.goto("/support-inbox/feedback");
    const search = page.getByRole("searchbox", { name: "Search feedback" });
    await choose(page, "Status", ["New"]);
    await choose(page, "Type", ["Idea or suggestion"]);
    await choose(page, "Rating", ["Terrible"], true);
    await choose(page, "Sort by", ["Oldest first"]);
    await search.fill("dark theme");
    await expect(page).toHaveURL(/[?&]q=dark/u);
    await staysAfter(page, "Feedback", async (glance) => {
      await expect.soft(search).toHaveValue("dark theme");
      await expectFilters(
        page,
        {
          Status: "New",
          Type: "Idea or suggestion",
          Rating: "Except Terrible",
          "Sort by": "Oldest",
        },
        glance,
      );
    });
  });
}

for (const [size, width] of [
  ["a laptop", 1600],
  ["a phone", 390],
] as const)
  for (const [name, second, text] of [
    ["Support", "Category", "Payment or billing"],
    ["Feedback", "Type", "Idea or suggestion"],
  ] as const)
    test(`one Back leaves ${name} on ${size} after two filters, and first closes what is open`, async ({
      page,
      academy,
    }) => {
      test.slow();
      await page.setViewportSize({ width, height: 850 });
      await openTheQueue(page, academy);
      await page.goto("/students");
      await title(page, "Students");
      await menu(page, name);
      await title(page, name);
      await choose(page, "Status", [name === "Support" ? "Resolved" : "New"]);
      await choose(page, second, [text]);
      const address = () => new URL(page.url()).search;
      const list = address();
      expect(new URLSearchParams(list).size).toBe(2);
      const isLeft = async () => {
        await page.goBack();
        await title(page, "Students");
        await page.goForward();
        await title(page, name);
        await expect.poll(address).toBe(list);
        await expect(
          allFilters(page).or(filter(page, second)).first(),
        ).toBeVisible();
      };
      await isLeft();

      // The two reports sent by `openTheQueue`: one is a payment, one an idea.
      const words =
        name === "Support"
          ? "Remember the double payment"
          : "Remember the dark theme";
      const panelName =
        name === "Support" ? "Report details" : "Feedback details";
      const report = page
        .locator(`[aria-label="${panelName}"]`)
        .getByRole("heading", { name: words });
      const open = async () => {
        await page
          .getByRole("button", { name: new RegExp(words, "u") })
          .first()
          .click();
        await expect(report).toBeVisible();
        expect(new URLSearchParams(address()).get("ticket")).toHaveLength(22);
      };
      const at = await steps(page);
      const closedToList = async () => {
        await expect(report).toHaveCount(0);
        await expect.poll(address).toBe(list);
        await expect.poll(() => steps(page)).toBe(at);
      };
      const cross = page.getByRole("button", {
        name: "Close panel",
        exact: true,
      });
      const ways: [string, () => Promise<unknown>][] = [
        ["Back", () => page.goBack()],
        ["Escape", () => page.keyboard.press("Escape")],
        ["the cross", () => cross.click()],
        ...(isPhone(page)
          ? ([["a tap beside the sheet", () => page.mouse.click(195, 40)]] as [
              string,
              () => Promise<unknown>,
            ][])
          : []),
      ];
      for (const [way, close] of ways)
        await test.step(way, async () => {
          await open();
          await page.waitForTimeout(500);
          await close();
          await closedToList();
        });
      await test.step("the cross, after a reload", async () => {
        await open();
        await page.reload();
        await expect(report).toBeVisible();
        await page.waitForTimeout(500);
        await cross.click();
        await closedToList();
      });
      await isLeft();
    });

for (const [size, width] of [
  ["a laptop", 1600],
  ["a phone", 390],
] as const)
  test(`a report opened by a link on ${size} closes to its list`, async ({
    page,
    academy,
  }) => {
    test.slow();
    await page.setViewportSize({ width, height: 850 });
    const { lag, theme } = await openTheQueue(page, academy);
    for (const [path, id, words, panelName] of [
      ["/support-inbox", lag, "Remember the lagging video", "Report details"],
      [
        "/support-inbox/feedback",
        theme,
        "Remember the dark theme",
        "Feedback details",
      ],
    ] as const) {
      const panel = page.locator(`[aria-label="${panelName}"]`);
      await page.goto("/students");
      await title(page, "Students");
      await page.goto(`${path}?ticket=${id}`);
      const heading = panel.getByRole("heading", { name: words });
      await expect(heading).toBeVisible();
      await page.waitForTimeout(500);
      await page
        .getByRole("button", { name: "Close panel", exact: true })
        .click();
      await expect(heading).toHaveCount(0);
      await expect
        .poll(() => new URL(page.url()).pathname + new URL(page.url()).search)
        .toBe(path);
      await page.goBack();
      await title(page, "Students");
    }
  });

test("a filter chosen and the next report opened beside a report stay one step", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1600, height: 850 });
  await openTheQueue(page, academy);
  await page.goto("/students");
  await title(page, "Students");
  await menu(page, "Support");
  await title(page, "Support");
  const at = await steps(page);
  const panel = page.locator('[aria-label="Report details"]');
  await page
    .getByRole("button", { name: /Remember the double payment/u })
    .first()
    .click();
  await expect(
    panel.getByRole("heading", { name: "Remember the double payment" }),
  ).toBeVisible();
  await choose(page, "Status", ["In progress"]);
  await panel.getByRole("button", { name: /^Next/u }).click();
  await expect(
    panel.getByRole("heading", { name: "Remember the lagging video" }),
  ).toBeVisible();
  await page.goBack();
  await expect(panel.getByRole("heading")).toHaveCount(0);
  await expectFilters(page, { Status: "2 statuses" });
  await expect.poll(() => steps(page)).toBe(at);
  await page.goBack();
  await title(page, "Students");
});

test("the menu brings Support and Feedback back each as it was left", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/support-inbox");
  await choose(page, "Status", ["Waiting on student"]);
  await menu(page, "Feedback");
  await title(page, "Feedback");
  await choose(page, "Status", ["Reviewed"]);
  // Straight from one to the other, then by way of another section.
  await menu(page, "Support");
  await title(page, "Support");
  await expectFilters(page, { Status: "2 statuses" });
  await menu(page, "Feedback");
  await title(page, "Feedback");
  await expectFilters(page, { Status: "Reviewed" });
  await menu(page, "Students");
  await title(page, "Students");
  await menu(page, "Support");
  await title(page, "Support");
  await expectFilters(page, { Status: "2 statuses" });
  await menu(page, "Feedback");
  await title(page, "Feedback");
  await expectFilters(page, { Status: "Reviewed" });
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
  await expectFilters(page, { Status: "Active" });
  await choose(page, "Status", ["Open", "In progress", "Waiting on student"]);
  const listed = page.getByRole("button", {
    name: /Remember what is resolved/u,
  });
  await staysAfter(page, "Support", async () => {
    await expectFilters(page, { Status: "Status" });
    await expect.soft(listed).toBeVisible();
  });
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expectFilters(page, { Status: "Active" });
  await expect(listed).toHaveCount(0);
});

test("a half-written reply waits, and one the server refused is not lost", async ({
  page,
  academy,
}) => {
  const { lag } = await openTheQueue(page, academy, "Remember my reply");
  await page.goto(`/support-inbox?ticket=${lag}`);
  const panel = page.locator('[aria-label="Report details"]');
  const reply = panel.getByRole("textbox", { name: "Your reply" });
  await reply.click();
  await page.keyboard.type("Please try another browser");
  await expect(reply).toContainText("Please try another browser");
  await page.reload();
  await expect(reply).toContainText("Please try another browser");

  // Refused while the box is open, and again once its report is closed.
  await page.route("**/support/tickets/*/messages*", (route) => route.abort());
  const send = panel.getByRole("button", { name: "Send", exact: true });
  await send.click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(reply).toContainText("Please try another browser");
  await page.unroute("**/support/tickets/*/messages*");
  let refuse = () => {};
  const held = new Promise<void>((resolve) => (refuse = resolve));
  await page.route("**/support/tickets/*/messages*", async (route) => {
    await held;
    await route.abort();
  });
  await send.click();
  await expect(panel.getByRole("button", { name: "Sending…" })).toBeVisible();
  await menu(page, "Students");
  await title(page, "Students");
  const failed = page.waitForEvent("requestfailed", (request) =>
    /\/messages/u.test(request.url()),
  );
  refuse();
  await failed;
  await page.goBack();
  await expect(reply).toContainText("Please try another browser");
  await page.reload();
  await expect(reply).toContainText("Please try another browser");

  await page.unroute("**/support/tickets/*/messages*");
  await send.click();
  await expect(panel.getByText("Please try another browser")).toBeVisible();
  await expect(reply).not.toContainText("Please try another browser");
  await page.reload();
  await expect(panel.getByText("Please try another browser")).toBeVisible();
  await expect(reply).not.toContainText("Please try another browser");
});

test("a half-made edit of a sent note or reply is open again after a reload", async ({
  page,
  academy,
}) => {
  const { lag } = await openTheQueue(page, academy, "Remember my edits");
  for (const [content, internal] of [
    ["The first note", true],
    ["The first reply", false],
  ] as const) {
    const sent = await page.request.post(
      `${API_URL}/support/tickets/${lag}/messages`,
      { data: { content, internal } },
    );
    expect(sent.status()).toBe(201);
  }
  await page.goto(`/support-inbox?ticket=${lag}`);
  const panel = page.locator('[aria-label="Report details"]');
  for (const what of ["note", "reply"]) {
    const message = panel
      .getByRole("listitem")
      .filter({ hasText: `The first ${what}` });
    const box = panel.getByRole("textbox", { name: `Edit ${what}` });
    await message.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: `Edit ${what}` }).click();
    await box.fill(`The better ${what}`);
    await expect(box).toContainText(`The better ${what}`);
    await page.reload();
    await expect(box).toContainText(`The better ${what}`);

    // Cancelled, it is gone; made again and saved, it is not offered again.
    await panel.getByRole("button", { name: "Cancel" }).click();
    await expect(box).toHaveCount(0);
    await page.reload();
    await expect(message).toBeVisible();
    await expect(box).toHaveCount(0);
    await message.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: `Edit ${what}` }).click();
    await expect(box).toContainText(`The first ${what}`);
    await box.fill(`The best ${what}`);
    await panel.getByRole("button", { name: /^Save/u }).click();
    await expect(box).toHaveCount(0);
    await page.reload();
    await expect(panel.getByText(`The best ${what}`)).toBeVisible();
    await expect(box).toHaveCount(0);
  }
});

test("an edit changed back while it is being saved waits through a reload", async ({
  page,
  academy,
}) => {
  const { lag } = await openTheQueue(
    page,
    academy,
    "Remember my change of mind",
  );
  const sent = await page.request.post(
    `${API_URL}/support/tickets/${lag}/messages`,
    { data: { content: "The first note", internal: true } },
  );
  expect(sent.status()).toBe(201);
  await page.goto(`/support-inbox?ticket=${lag}`);
  const panel = page.locator('[aria-label="Report details"]');
  const box = panel.getByRole("textbox", { name: "Edit note" });
  await panel
    .getByRole("listitem")
    .filter({ hasText: "The first note" })
    .getByRole("button", { name: "More" })
    .click();
  await page.getByRole("menuitem", { name: "Edit note" }).click();

  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  let onItsWay = false;
  await page.route("**/support/tickets/*/messages/*", async (route) => {
    onItsWay = true;
    await held;
    await route.continue();
  });
  await box.fill("The better note");
  await panel.getByRole("button", { name: /^Save/u }).click();
  await expect.poll(() => onItsWay).toBe(true);
  await box.fill("The first note");
  const saved = page.waitForResponse("**/support/tickets/*/messages/*");
  letGo();
  await (await saved).finished();
  await expect(
    panel.getByRole("button", { name: /^Save(?!\p{L})/u }),
  ).toBeEnabled();
  await expect(box).toContainText("The first note");
  await page.reload();
  await expect(box).toContainText("The first note");
});

test("a half-written comment on a task waits through a reload", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const made = await page.request.post(`${API_URL}/tasks`, {
    data: { title: "Remember my comment" },
  });
  expect(made.ok(), await made.text()).toBe(true);
  await page.goto("/tasks");
  const task = page.getByRole("button", { name: "Remember my comment" });
  const panel = page.getByRole("complementary", { name: "Task details" });
  const box = panel.getByRole("textbox", { name: "Comment" });
  // By itself: a press on the row of the open task closes it.
  const reopened = () => expect(box).toBeVisible();
  await task.first().click();
  await box.click();
  await page.keyboard.type("Half a thought");
  await expect(box).toContainText("Half a thought");
  await page.reload();
  await expect(task.first()).toBeVisible();
  await reopened();
  await expect(box).toContainText("Half a thought");
  await panel.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(box).not.toContainText("Half a thought");
  await page.reload();
  await expect(task.first()).toBeVisible();
  await reopened();
  await expect(panel.getByText("Half a thought")).toBeVisible();
  await expect(box).not.toContainText("Half a thought");
});

test("on a phone a half-written reply is still in reach after a team note is sent", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { lag } = await openTheQueue(page, academy, "Remember on the phone");
  await page.goto(`/support-inbox?ticket=${lag}`);
  const panel = page.locator('[aria-label="Report details"]');
  const reply = panel.getByRole("textbox", { name: "Your reply" });
  const note = panel.getByRole("textbox", { name: "Team note" });
  const unwritten = panel.getByRole("button", { name: /^Reply to/u });

  await unwritten.click();
  await reply.click();
  await page.keyboard.type("Dear learner");
  await panel.getByRole("tab", { name: "Team note" }).click();
  await note.click();
  await page.keyboard.type("Only for the team");
  await panel.getByRole("button", { name: "Add note" }).click();
  await expect(
    panel.getByRole("listitem").filter({ hasText: "Only for the team" }),
  ).toBeVisible();

  await panel.getByRole("tab", { name: "Reply" }).click();
  await expect(reply).toContainText("Dear learner");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    panel.getByRole("listitem").filter({ hasText: "Dear learner" }),
  ).toBeVisible();
  // Nothing is left to send: the box makes room for the report again.
  await expect(unwritten).toBeVisible();
});

test("on a phone a team note begun while a reply is on its way stays open", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { panel, reply, note, tab, write, send, accept } =
    await openWithHeldMessages(page, academy);
  await write(reply, "Dear learner");
  await send("Send");
  await tab("Team note");
  await expect(note).toBeVisible();
  await accept();
  await expect(
    panel.getByRole("listitem").filter({ hasText: "Dear learner" }),
  ).toBeVisible();
  await write(note, "Only for the team");
});

test("a report pressed right after it was closed opens again", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openTheQueue(page, academy, "Remember the quick press");
  await page.goto("/support-inbox");
  const row = page.getByRole("button", { name: /Remember the quick press/u });
  const panel = page.locator('[aria-label="Report details"]');
  await row.first().click();
  await expect(panel).toBeVisible();
  // Pressed in the page itself, as soon as the address is the list's again:
  // the row is not drawn anew by then.
  const pressed = row.first().evaluate(
    (button) =>
      new Promise<void>((done) => {
        const press = () => {
          if (new URLSearchParams(location.search).has("ticket"))
            return void setTimeout(press);
          (button as HTMLElement).click();
          done();
        };
        press();
      }),
  );
  await page.keyboard.press("Escape");
  await pressed;
  await expect
    .poll(() => new URL(page.url()).searchParams.has("ticket"))
    .toBe(true);
  await expect(panel).toBeVisible();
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
  // The box is emptied once the server has it: only then is a reload fair.
  await expect(note).not.toContainText("one more thing");
  await expect(panel.getByText(/and one more thing/u).first()).toBeVisible();
  await page.reload();
  await expect(
    panel.getByRole("textbox", { name: "Your reply" }),
  ).not.toContainText("one more thing");
});

/** A report open for the team, whose messages wait for an answer. */
async function openWithHeldMessages(page: Page, academy: Academy) {
  const { lag } = await openTheQueue(page, academy, "Remember what I sent");
  await page.goto(`/support-inbox?ticket=${lag}`);
  const panel = page.locator('[aria-label="Report details"]');
  const waiting: ((accepted: boolean) => void)[] = [];
  await page.route(/\/support\/tickets\/[^/]+\/messages/u, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const accepted = await new Promise<boolean>((answer) =>
      waiting.push(answer),
    );
    if (accepted) return route.continue();
    // Nobody is left to answer after a reload.
    await route.abort().catch(() => undefined);
  });
  const go = async (report: string) => {
    await page
      .getByRole("button", { name: new RegExp(report, "u") })
      .first()
      .click();
    await expect(panel.getByRole("heading", { name: report })).toBeVisible();
  };
  const reply = panel.getByRole("textbox", { name: "Your reply" });
  const note = panel.getByRole("textbox", { name: "Team note" });
  if (isPhone(page))
    await panel.getByRole("button", { name: /^Reply to/u }).click();
  await expect(reply).toBeVisible();
  return {
    panel,
    reply,
    note,
    tab: (name: string) => panel.getByRole("tab", { name }).click(),
    write: async (box: typeof note, words: string) => {
      await box.click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type(words);
      await expect(box).toContainText(words);
    },
    /** Presses the button and waits until the message is on its way. */
    send: async (button: "Send" | "Add note") => {
      waiting.length = 0;
      await panel.getByRole("button", { name: button, exact: true }).click();
      await expect.poll(() => waiting.length).toBe(1);
    },
    refuse: async () => {
      const failed = page.waitForEvent("requestfailed", (request) =>
        /\/messages/u.test(request.url()),
      );
      waiting.shift()!(false);
      await failed;
    },
    accept: async () => {
      const sent = page.waitForResponse(
        (response) =>
          /\/messages/u.test(response.url()) &&
          response.request().method() === "POST",
      );
      waiting.shift()!(true);
      await (await sent).finished();
    },
    leave: () => go("Remember the double payment"),
    comeBack: () => go("Remember what I sent"),
  };
}
const SECRET = "Only the team may read this";

test("a reply and a team note each keep their own words and files, and the student gets the reply alone", async ({
  page,
  context,
  academy,
}) => {
  test.slow();
  const { lag, learner } = await openTheQueue(
    page,
    academy,
    "Remember them apart",
  );
  await page.goto(`/support-inbox?ticket=${lag}`);
  const panel = page.locator('[aria-label="Report details"]');
  const reply = panel.getByRole("textbox", { name: "Your reply" });
  const note = panel.getByRole("textbox", { name: "Team note" });
  const tab = (name: string) => panel.getByRole("tab", { name }).click();
  const write = async (box: typeof note, words: string, fileName: string) => {
    await box.click();
    await page.keyboard.type(words);
    await expect(
      panel.getByRole("button", { name: "Add a file" }),
    ).toBeEnabled();
    await panel.locator('input[type="file"][multiple]').setInputFiles({
      name: fileName,
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n%%EOF"),
    });
    await expect(removes(fileName)).toBeVisible();
  };
  const removes = (fileName: string) =>
    panel.getByRole("button", { name: `Remove ${fileName}` });

  await write(reply, "Dear learner", "steps.pdf");
  await tab("Team note");
  await expect(note).toBeVisible();
  await expect(note).not.toContainText("Dear learner");
  await expect(removes("steps.pdf")).toHaveCount(0);
  await write(note, SECRET, "secret.pdf");
  await tab("Reply");
  await expect(reply).toContainText("Dear learner");
  await expect(reply).not.toContainText(SECRET);
  await expect(removes("steps.pdf")).toBeVisible();
  await expect(removes("secret.pdf")).toHaveCount(0);

  // Both sent, each as what it was written as.
  const sent = panel.getByRole("listitem");
  await tab("Team note");
  await panel.getByRole("button", { name: "Add note" }).click();
  await expect(sent.filter({ hasText: SECRET }).first()).toBeVisible();
  await tab("Reply");
  await expect(reply).toContainText("Dear learner");
  await expect(removes("steps.pdf")).toBeVisible();
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(sent.filter({ hasText: "Dear learner" }).first()).toBeVisible();

  await context.clearCookies();
  await academy.signInAs(learner);
  await page.goto(`/support/${lag}`);
  await expect(page.getByText("Dear learner")).toBeVisible();
  await expect(page.getByText("steps.pdf").first()).toBeVisible();
  await expect(page.getByText(SECRET)).toHaveCount(0);
  await expect(page.getByText("secret.pdf")).toHaveCount(0);
});

test("a refused team note never comes back as a reply, and a reply not as a note", async ({
  page,
  academy,
}) => {
  test.slow();
  const { panel, reply, note, tab, write, send, refuse, leave, comeBack } =
    await openWithHeldMessages(page, academy);

  await test.step("left with Reply chosen", async () => {
    await tab("Team note");
    await write(note, SECRET);
    await send("Add note");
    await tab("Reply");
    await leave();
    await refuse();
    await comeBack();
    await expect(note).toContainText(SECRET);
    await page.reload();
    await expect(note).toContainText(SECRET);
  });
  await test.step("still open with Reply chosen", async () => {
    await send("Add note");
    await tab("Reply");
    await expect(reply).not.toContainText(SECRET);
    await refuse();
    await expect(panel.getByRole("alert")).toContainText(
      "note is not sent yet",
    );
    await expect(reply).not.toContainText(SECRET);
    await tab("Team note");
    await expect(note).toContainText(SECRET);
  });
  await test.step("open again, with Reply chosen once more", async () => {
    await send("Add note");
    await write(note, " again");
    await leave();
    await comeBack();
    await tab("Reply");
    await expect(reply).not.toContainText(SECRET);
    await refuse();
    await expect(reply).not.toContainText(SECRET);
    await tab("Team note");
    await expect(note).toContainText(`${SECRET} again`);
    await page.reload();
    await expect(note).toContainText(`${SECRET} again`);
  });
  await test.step("the same, closed again before the answer", async () => {
    await send("Add note");
    await write(note, " today");
    await leave();
    await comeBack();
    await tab("Reply");
    await leave();
    await refuse();
    await comeBack();
    await expect(note).toContainText(`${SECRET} again today`);
  });
  await test.step("reloaded with Reply chosen, before any answer", async () => {
    await send("Add note");
    await tab("Reply");
    await expect(reply).not.toContainText(SECRET);
    await page.reload();
    await expect(note).toContainText(SECRET);
  });
  await test.step("a reply, left with Team note chosen", async () => {
    await tab("Reply");
    await write(reply, "Dear learner");
    await send("Send");
    await tab("Team note");
    await leave();
    await refuse();
    await comeBack();
    await expect(reply).toContainText("Dear learner");
    await expect(reply).not.toContainText(SECRET);
    await tab("Team note");
    await expect(note).toContainText(SECRET);
    await expect(note).not.toContainText("Dear learner");
  });
});

test("a refused message comes back beside what was written since", async ({
  page,
  academy,
}) => {
  test.slow();
  const { panel, reply, note, tab, write, send, refuse, leave, comeBack } =
    await openWithHeldMessages(page, academy);

  await test.step("its report is open again, and empty", async () => {
    await tab("Team note");
    await write(note, SECRET);
    await send("Add note");
    await leave();
    await comeBack();
    await tab("Reply");
    await expect(reply).not.toContainText(SECRET);
    await refuse();
    await expect(panel.getByRole("alert")).toContainText(
      "note is not sent yet",
    );
    await tab("Team note");
    await expect(note).toContainText(SECRET);
  });
  await test.step("a reply was begun there: both wait", async () => {
    await send("Add note");
    await leave();
    await comeBack();
    await tab("Reply");
    await write(reply, "Dear learner");
    await refuse();
    await expect(reply).toContainText("Dear learner");
    await expect(reply).not.toContainText(SECRET);
    await page.reload();
    await expect(reply).toContainText("Dear learner");
  });
  await test.step("the note still waits once the reply is sent", async () => {
    await page.unroute(/\/support\/tickets\/[^/]+\/messages/u);
    await panel.getByRole("button", { name: "Send", exact: true }).click();
    await expect(reply).not.toContainText("Dear learner");
    await tab("Team note");
    await expect(note).toContainText(SECRET);
    await expect(note).not.toContainText("Dear learner");
    await panel.getByRole("button", { name: "Add note" }).click();
    await expect(note).not.toContainText(SECRET);
    await page.reload();
    await expect(panel.getByText("Dear learner")).toBeVisible();
    await expect(reply).toBeVisible();
    await expect(reply).not.toContainText(SECRET);
  });
});

test("words added to a team note that is then sent stay a team note", async ({
  page,
  academy,
}) => {
  const { panel, note, tab, write, send, accept, leave, comeBack } =
    await openWithHeldMessages(page, academy);
  await tab("Team note");
  await write(note, SECRET);
  await send("Add note");
  await write(note, " and more");
  await accept();
  // What was sent is not offered again, only what was added.
  await expect(note).toContainText("and more");
  await expect(note).not.toContainText(SECRET);
  await expect(panel.getByRole("button", { name: "Add note" })).toBeEnabled();
  await page.reload();
  await expect(note).toContainText("and more");
  await expect(note).not.toContainText(SECRET);

  await test.step("also when its report was left and is open again", async () => {
    await send("Add note");
    await write(note, " and the last");
    await leave();
    await comeBack();
    await expect(note).toContainText("and more and the last");
    // What is still on its way cannot be sent a second time from here.
    await expect(
      panel.getByRole("button", { name: "Sending…" }),
    ).toBeDisabled();
    await accept();
    await expect(panel.getByRole("button", { name: "Add note" })).toBeEnabled();
    await expect(note).not.toContainText("and more");
    await expect(note).toContainText("and the last");
  });
});

test("a sent reply does not come back when only a file was added to it", async ({
  page,
  academy,
}) => {
  const { panel, reply, write, send, accept, leave, comeBack } =
    await openWithHeldMessages(page, academy);
  await write(reply, "Dear learner");
  await send("Send");
  await panel.locator('input[type="file"][multiple]').setInputFiles({
    name: "steps.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF"),
  });
  const file = panel.getByRole("button", { name: "Remove steps.pdf" });
  await expect(file).toBeVisible();
  await leave();
  await comeBack();
  await expect(file).toBeVisible();
  await accept();
  await expect(
    panel.getByRole("listitem").filter({ hasText: "Dear learner" }).first(),
  ).toBeVisible();
  await expect(reply).not.toContainText("Dear learner");
  await expect(file).toBeVisible();
});

test("a reply written in place of a team note that is then sent stays a reply", async ({
  page,
  academy,
}) => {
  test.slow();
  const { panel, reply, note, tab, write, send, accept, leave, comeBack } =
    await openWithHeldMessages(page, academy);
  const writeInstead = async () => {
    await tab("Reply");
    await reply.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("Dear learner");
    await expect(reply).toContainText("Dear learner");
    await expect(reply).not.toContainText(SECRET);
  };
  const answer = panel.getByRole("button", { name: "Send", exact: true });

  await test.step("with the report open", async () => {
    await tab("Team note");
    await write(note, SECRET);
    await send("Add note");
    await writeInstead();
    await accept();
    await expect(answer).toBeEnabled();
    await expect(reply).toContainText("Dear learner");
    await page.reload();
    await expect(reply).toContainText("Dear learner");
  });
  await test.step("after leaving it", async () => {
    await tab("Team note");
    await note.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(`${SECRET} too`);
    await send("Add note");
    await writeInstead();
    await leave();
    await accept();
    await comeBack();
    await expect(panel.getByText(`${SECRET} too`)).toBeVisible();
    await expect(reply).toContainText("Dear learner");
    await expect(answer).toBeEnabled();
  });
  await test.step("open again before the note has gone out", async () => {
    await tab("Team note");
    await note.click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type(`${SECRET} later`);
    await send("Add note");
    await writeInstead();
    await leave();
    await comeBack();
    await expect(reply).toContainText("Dear learner");
    await accept();
    await expect(reply).toContainText("Dear learner");
    await expect(answer).toBeEnabled();
  });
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

test("a report sent after leaving the form keeps what a newer one chose", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("newer");
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(/\/v1\/support\/tickets$/u, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await page.goto("/support/new?type=problem");
  const words = page.locator("form").getByRole("textbox").first();
  const kind = (name: RegExp) => page.getByRole("radio", { name });
  await kind(/Payment or billing/u).click();
  await words.click();
  await page.keyboard.type("I paid two times");
  const asked = page.waitForRequest(
    (request) =>
      request.method() === "POST" && /\/support\/tickets$/u.test(request.url()),
  );
  await page.getByRole("button", { name: "Submit" }).click();
  await asked;
  await page.getByRole("tab", { name: "Your reports" }).click();
  await expect(page).toHaveURL(/\/support\/?$/u);
  await page.getByRole("tab", { name: "Report a problem" }).click();
  await kind(/Video or playback/u).click();
  await words.click();
  await page.keyboard.type("The video is black");
  const sent = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      /\/support\/tickets$/u.test(response.url()),
  );
  letGo();
  await (await sent).finished();
  await expect(page.getByRole("button", { name: "Submit" })).toBeEnabled();
  await page.reload();
  await expect(kind(/Video or playback/u)).toBeChecked();
  await expect(words).toContainText("The video is black");
  await expect(words).not.toContainText("I paid two times");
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
    page
      .locator('[aria-label="Feedback details"]')
      .getByRole("heading", { name: "Remember the dark theme" }),
  ).toBeVisible();
});
