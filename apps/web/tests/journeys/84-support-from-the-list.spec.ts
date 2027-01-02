/**
 * Support and Feedback worked through from the list: a value is changed in
 * the row without opening the report, a report that leaves the list comes
 * back with Undo, and feedback has a page of its own. An answer and a team
 * note go with Enter, each with a sound file.
 */
import type { Page } from "@playwright/test";

import { PORTS } from "./support/ports";
import { expect, test, type Academy } from "./support/test";

const API_URL = `http://127.0.0.1:${PORTS.api}/v1`;
const REPORT = "The certificate shows my old name";
const FEEDBACK = "Please add a dark theme for certificates";

test("a report is changed from its row, resolved and brought back", async ({
  page,
  context,
  academy,
}) => {
  await academy.signedInLearner("from_the_list");
  for (const data of [
    { kind: "problem", category: "bug", content: REPORT },
    { kind: "feedback", category: "idea", content: FEEDBACK, rating: 5 },
  ]) {
    const sent = await context.request.post(`${API_URL}/support/tickets`, {
      data,
    });
    expect(sent.status()).toBe(201);
  }

  await context.clearCookies();
  await academy.signInAsAdmin();
  await page.goto("/support-inbox");
  const row = (content: string) =>
    page.getByRole("listitem").filter({
      has: page.getByRole("button", { name: new RegExp(content, "u") }),
    });
  const report = row(REPORT);
  await expect(report).toBeVisible();
  await expect(row(FEEDBACK)).toHaveCount(0);

  // Changed in the row: the report stays closed.
  await report.getByRole("button", { name: /^Priority/u }).click();
  await page.getByRole("option", { name: "High" }).click();
  await expect(
    report.getByRole("button", { name: "Priority: High" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/support-inbox\/?$/u);
  await expect(
    page.locator('[aria-label="Report details"]').getByRole("heading"),
  ).toHaveCount(0);

  // Resolved, it leaves the list of what is active; Undo brings it back.
  await report.getByRole("button", { name: /^Status/u }).click();
  await page.getByRole("option", { name: /Resolved/u }).click();
  await expect(page.getByText(/It left this list/u)).toBeVisible();
  await expect(report).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(
    report.getByRole("button", { name: "Status: Open" }),
  ).toBeVisible();

  // Feedback is a page of its own.
  await page.goto("/support-inbox/feedback");
  await expect(
    page.getByRole("heading", { level: 1, name: "Feedback" }),
  ).toBeVisible();
  await expect(row(FEEDBACK)).toBeVisible();
  await expect(row(REPORT)).toHaveCount(0);
});

/** A second of silence. */
function silentWav(): Buffer {
  const samples = Buffer.alloc(8000, 128);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.length, 40);
  return Buffer.concat([header, samples]);
}

test("staff answer and leave a note with Enter, each with a sound file", async ({
  page,
  context,
  academy,
}) => {
  await academy.signedInLearner("sound_answer");
  const sent = await context.request.post(`${API_URL}/support/tickets`, {
    data: { kind: "problem", category: "bug", content: REPORT },
  });
  expect(sent.status()).toBe(201);
  const { data } = (await sent.json()) as { data: { id: string } };

  await context.clearCookies();
  await academy.signInAsAdmin();
  await page.goto(`/support-inbox?ticket=${data.id}`);
  const answer = page.getByRole("region", { name: "Answer" });

  for (const [tab, label, file] of [
    ["Reply", "Your reply", "how-to-fix-it.wav"],
    ["Team note", "Team note", "for-the-team.wav"],
  ] as const) {
    await answer.getByRole("tab", { name: tab }).click();
    await answer.getByRole("textbox", { name: label }).click();
    // Shift+Enter is a new line, not a send.
    await page.keyboard.type(`First line of ${file}`);
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type(`Second line of ${file}`);
    await answer.locator('input[type="file"]').setInputFiles({
      name: file,
      mimeType: "audio/wav",
      buffer: silentWav(),
    });
    await expect(
      answer.getByRole("button", { name: /^(?:Send|Add note)$/u }),
    ).toBeEnabled();
    await answer.getByRole("textbox", { name: label }).press("Enter");

    const message = page
      .getByRole("listitem")
      .filter({ hasText: `First line of ${file}` })
      .filter({ hasText: `Second line of ${file}` });
    await expect(message).toBeVisible();
    await expect(message.getByRole("button", { name: /^Play/u })).toBeEnabled();
    await expect(
      answer.getByRole("textbox", { name: label }),
    ).not.toContainText(file);
  }
});

/** The team's list, with one new report of a learner in it. */
async function openListWith(
  page: Page,
  academy: Academy,
  report: string,
  before: (id: string) => Promise<void> = async () => {},
) {
  await academy.signedInLearner("one_report");
  const sent = await page.request.post(`${API_URL}/support/tickets`, {
    data: { kind: "problem", category: "bug", content: report },
  });
  expect(sent.status()).toBe(201);
  const { data } = (await sent.json()) as { data: { id: string } };
  await page.context().clearCookies();
  await academy.signInAsAdmin();
  await before(data.id);
  await page.goto("/support-inbox");
  const row = page.getByRole("listitem").filter({
    has: page.getByRole("button", { name: new RegExp(report, "u") }),
  });
  await expect(row).toBeVisible();
  const choose = async (field: string, option: RegExp) => {
    await row
      .getByRole("button", { name: new RegExp(`^${field}`, "u") })
      .click();
    await page.getByRole("option", { name: option }).click();
  };
  return { id: data.id, row, choose };
}

test("an old list and an old Undo leave a colleague's newer change alone", async ({
  page,
  academy,
}) => {
  const { id, row, choose } = await openListWith(
    page,
    academy,
    "Two of us handle this",
  );
  const colleague = async (values: Record<string, unknown>) =>
    expect(
      (
        await page.request.patch(`${API_URL}/support/tickets/${id}`, {
          data: values,
        })
      ).status(),
    ).toBe(200);
  const changed = page.getByText(/Someone else has just changed this/u);

  await colleague({ priority: "urgent" });
  await choose("Priority", /^Low/u);
  await expect(changed).toBeVisible();
  await expect(
    row.getByRole("button", { name: "Priority: Urgent" }),
  ).toBeVisible();

  await choose("Status", /Resolved/u);
  await expect(page.getByText(/It left this list/u)).toBeVisible();
  await colleague({ status: "waiting" });
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(changed).toBeVisible();
  await expect(
    row.getByRole("button", { name: /^Status: Waiting/u }),
  ).toBeVisible();
});

test("Undo is offered although the row waits in a list seen with other filters", async ({
  page,
  academy,
}) => {
  const { row, choose } = await openListWith(
    page,
    academy,
    "Seen two ways",
    // Auto-assign gives it to a staff member when an earlier test file left
    // one behind; here nobody has it.
    async (id) => {
      await page.request.patch(`${API_URL}/support/tickets/${id}`, {
        data: { assigneeId: null },
      });
    },
  );
  const pressNotAssigned = async () => {
    await page.getByRole("button", { name: /^Assignee filter/u }).click();
    const window = page.getByRole("dialog").last();
    await window.getByText("Not assigned", { exact: true }).click();
    await window.getByRole("button", { name: "Done" }).click();
  };
  await pressNotAssigned();
  await expect(page).toHaveURL(/assignee=none/u);
  await expect(row).toBeVisible();
  await pressNotAssigned();
  await expect(page).not.toHaveURL(/assignee=none/u);
  await choose("Status", /Resolved/u);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row.getByRole("button", { name: "Status: Open" })).toBeVisible();
});

test("Undo is offered although the list could not be loaded again", async ({
  page,
  academy,
}) => {
  const { id, choose } = await openListWith(page, academy, "Slow list");
  const list = /\/support\/admin\/tickets\?/u;
  await page.route(list, (route) =>
    route.fulfill({
      status: 500,
      json: { success: false, error: { message: "Not now" } },
    }),
  );
  await choose("Status", /Resolved/u);
  await expect(
    page.getByText(/The list could not be loaded again/u),
  ).toBeVisible({ timeout: 30_000 });
  await page.unroute(list);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Undone.")).toBeVisible();
  const now = await page.request.get(
    `${API_URL}/support/tickets/${id}?as=staff`,
  );
  expect((await now.json()).data.status).toBe("open");
});

test("the page works with a server that does not know repeats yet", async ({
  page,
  academy,
}) => {
  const { row, choose } = await openListWith(
    page,
    academy,
    "Between two releases",
    async () => {
      await page.route(/\/support\/admin\/tickets\?/u, async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        for (const ticket of body.data.tickets) delete ticket.repeats;
        await route.fulfill({ response, json: body });
      });
    },
  );
  const asked = page.waitForRequest((request) => request.method() === "PATCH");
  await choose("Priority", /^High/u);
  expect((await asked).postDataJSON()).toEqual({ priority: "high" });
  await expect(
    row.getByRole("button", { name: "Priority: High" }),
  ).toBeVisible();
  await row.getByRole("button", { name: /Between two releases/u }).click();
  await expect(
    page.locator('[aria-label="Report details"]').getByRole("heading").first(),
  ).toBeVisible();
  // The list may be on its way once more as the test ends.
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** What the video player's "Report" button writes (videoProblemReport.ts). */
const playerReport = (second: number) =>
  [
    "Video error reported by the learner from the player.",
    "",
    "Lesson: Event loop",
    "Page: https://procodrr.test/learn/node/event-loop",
    "Error: 3016 (media): The picture froze.",
    `Reported at: 2026-12-30T10:00:0${second}.000Z`,
    "",
    "The screenshot and the full request list are attached (video-report.json).",
  ].join("\n");

test("an error sent three times changes as one, also after its row left the list", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("same_error");
  const ids: string[] = [];
  for (const second of [1, 2, 3]) {
    const sent = await page.request.post(`${API_URL}/support/tickets`, {
      data: {
        kind: "problem",
        category: "video",
        content: playerReport(second),
      },
    });
    expect(sent.status()).toBe(201);
    ids.push((await sent.json()).data.id as string);
  }
  await page.context().clearCookies();
  await academy.signInAsAdmin();
  // Auto-assign shares them out; here nobody has them.
  for (const id of ids)
    await page.request.patch(`${API_URL}/support/tickets/${id}`, {
      data: { assigneeId: null },
    });
  const statuses = () =>
    Promise.all(
      ids.map(async (id) => {
        const now = await page.request.get(
          `${API_URL}/support/tickets/${id}?as=staff`,
        );
        return (await now.json()).data.status as string;
      }),
    );
  await page.goto("/support-inbox");
  const row = page
    .getByRole("listitem")
    .filter({ hasText: "The picture froze, sent 3 times" });
  await row.getByRole("button", { name: /The picture froze/u }).click();
  const panel = page.locator('[aria-label="Report details"]');
  const choose = async (now: RegExp, next: RegExp) => {
    await panel.getByRole("button", { name: now }).click();
    await page.getByRole("option", { name: next }).click();
  };

  await choose(/^Status: Open/u, /Resolved/u);
  await expect(page.getByText(/It left this list/u)).toBeVisible();
  await expect(row).toBeHidden();
  expect(await statuses()).toEqual(["resolved", "resolved", "resolved"]);
  await choose(/^Status: Resolved/u, /^Waiting/u);
  await expect.poll(statuses).toEqual(["waiting", "waiting", "waiting"]);
  // Loaded anew without its row in the list, it still stands for all three.
  await choose(/^Status: Waiting/u, /Resolved/u);
  await expect(row).toBeHidden();
  await page.reload();
  await choose(/^Status: Resolved/u, /^Waiting/u);
  await expect.poll(statuses).toEqual(["waiting", "waiting", "waiting"]);

  // Answered, the open one is a row of its own: the others stay as they are.
  await panel.getByRole("textbox", { name: "Your reply" }).click();
  await page.keyboard.type("It plays again");
  await panel.getByRole("button", { name: "Reply and resolve" }).click();
  await expect.poll(statuses).toEqual(["resolved", "resolved", "resolved"]);
  await expect(row).toBeHidden();
  await choose(/^Status: Resolved/u, /^Waiting/u);
  await expect.poll(statuses).toEqual(["resolved", "resolved", "waiting"]);
});

test("one's own reports in a colleague's link stay chosen beside others", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const me = await page.request.get(`${API_URL}/auth/me`);
  const { id } = (await me.json()).data as { id: string };
  await page.goto(`/support-inbox?assignee=${id}`);
  const filter = page.getByRole("button", { name: /^Assignee filter/u });
  await expect(filter).toHaveAccessibleName(/Assigned to me/u);
  await filter.click();
  const window = page.getByRole("dialog").last();
  await window.getByText("Not assigned", { exact: true }).click();
  await window.getByRole("button", { name: "Done" }).click();
  await expect(filter).toHaveAccessibleName(/2 assignees/u);
});

test("in the open report a change is said, Escape keeps a note, and an answer says where it went", async ({
  page,
  academy,
}) => {
  const { id, row } = await openListWith(page, academy, "Say what you did");
  await page.goto(`/support-inbox?ticket=${id}`);
  const panel = page.locator('[aria-label="Report details"]');
  const value = (field: string) =>
    panel.getByRole("button", { name: new RegExp(`^${field}`, "u") });

  // Changed twice in a row: the second press waits for the first.
  await value("Status").click();
  await page.getByRole("option", { name: /In progress/u }).click();
  await expect(page.getByText("Status: In progress").first()).toBeVisible();
  await expect(value("Status")).toHaveAccessibleName("Status: In progress");
  await expect(
    row.getByRole("button", { name: "Status: In progress" }),
  ).toBeVisible();
  await value("Category").click();
  await page.keyboard.press("1");
  await expect(value("Category")).toHaveAccessibleName(/Video or playback/u);

  await panel.getByRole("tab", { name: "Team note" }).click();
  await page.keyboard.type("Keep this note");
  await panel.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByText("Note added")).toBeVisible();
  const note = panel.locator("li[id^=support-note-]").first();
  await note.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Delete note" }).click();
  await expect(note.getByRole("alertdialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(note.getByRole("alertdialog")).toHaveCount(0);
  await expect(note).toContainText("Keep this note");

  await panel.getByRole("tab", { name: "Reply" }).click();
  await page.keyboard.type("It works again");
  await panel.getByRole("button", { name: "Reply and resolve" }).click();
  await expect(page.getByText(/^Sent to .+ and resolved$/u)).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(value("Status")).toHaveAccessibleName("Status: Resolved");
  await expect(panel.getByText("It works again")).toBeVisible();
});

test("Escape in the search leaves the box and keeps the words", async ({
  page,
  academy,
}) => {
  const { row } = await openListWith(page, academy, "Found by its words");
  const search = page.getByRole("searchbox", { name: "Search reports" });
  await search.fill("Found by its");
  await expect(page).toHaveURL(/Found/u);
  await search.press("Escape");
  await expect(search).not.toBeFocused();
  await expect(search).toHaveValue("Found by its");
  await expect(row).toBeVisible();
});

test("a reply with ten files is sent from a phone", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  const { id } = await openListWith(page, academy, "Ten files for this");
  await page.goto(`/support-inbox?ticket=${id}`);
  await page.getByRole("button", { name: /^Reply to/u }).click();
  const answer = page.getByRole("region", { name: "Answer" });
  await expect(
    answer.getByRole("button", { name: "Add a file" }),
  ).toBeEnabled();
  await answer.getByRole("textbox", { name: "Your reply" }).click();
  await page.keyboard.type("All ten are here");
  await answer.locator('input[type="file"]').setInputFiles(
    Array.from({ length: 10 }, (_, index) => ({
      name: `clip-${index}.wav`,
      mimeType: "audio/wav",
      buffer: silentWav(),
    })),
  );
  await expect(
    answer.getByRole("list", { name: "Files" }).getByRole("listitem"),
  ).toHaveCount(10);
  const send = answer.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeEnabled();
  // A click of the test tool also scrolls where a person cannot, so the
  // wheel and the mouse are used as a person would.
  await answer.getByRole("tab", { name: "Reply" }).hover();
  await page.mouse.wheel(0, 3000);
  await page.waitForTimeout(500);
  const place = (await send.boundingBox())!;
  await page.mouse.click(place.x + place.width / 2, place.y + place.height / 2);
  const message = page
    .getByRole("listitem")
    .filter({ hasText: "All ten are here" });
  await expect(message.getByRole("button", { name: /^Play/u })).toHaveCount(10);
});

test("on a phone a change in the open report is undone from its message", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { id } = await openListWith(page, academy, "Closed by mistake");
  await page.goto(`/support-inbox?ticket=${id}`);
  const panel = page.locator('[aria-label="Report details"]');
  await panel.getByRole("button", { name: /^Status: Open/u }).click();
  await page.getByRole("option", { name: /Resolved/u }).click();
  await expect(
    panel.getByRole("button", { name: /^Status: Resolved/u }),
  ).toBeVisible();

  // By its role: a screen reader finds it beside the open report too.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Undone.")).toBeVisible();
  await expect(
    panel.getByRole("button", { name: /^Status: Open/u }),
  ).toBeVisible();
});

test("the keyboard reaches the link to the team below the helpers", async ({
  page,
  academy,
}) => {
  const { id } = await openListWith(page, academy, "Who handles this one");
  await page.goto(`/support-inbox?ticket=${id}`);
  const panel = page.locator('[aria-label="Report details"]');
  await panel.getByRole("button", { name: /^Assignee/u }).click();
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Manage team" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/team/u);
});
