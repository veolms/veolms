/**
 * Changing tasks on a slow line: a task's controls rest until its change is
 * saved, Undo then takes back that change, and a new task being sent is one
 * resting form until it is made or refused.
 */
import type { Page, Route } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

/** Holds the next request of this kind until it is let go. */
async function holdNext(page: Page, url: RegExp, method: string) {
  let go!: (answer: (route: Route) => Promise<void>) => void;
  const released = new Promise<(route: Route) => Promise<void>>(
    (resolve) => (go = resolve),
  );
  let taken = false;
  await page.route(url, async (route) => {
    if (taken || route.request().method() !== method) return route.fallback();
    taken = true;
    await (
      await released
    )(route);
  });
  return {
    pass: () => go((route) => route.continue()),
    refuse: () =>
      go((route) =>
        route.fulfill({
          status: 500,
          json: { success: false, error: { message: "Not now" } },
        }),
      ),
  };
}

test("a task rests while a change is saved, and Undo takes back the last one", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const title = `quick ${Date.now().toString(36)}`;
  const made = await page.request.post(`${API}/tasks`, { data: { title } });
  const id = (await made.json()).data.task.id as string;
  const saved = async () =>
    (await (await page.request.get(`${API}/tasks/${id}`)).json()).data.task
      .status as string;

  await page.goto(`/tasks?q=${encodeURIComponent(title)}`);
  const line = page.getByRole("listitem").filter({ hasText: title });
  const status = line.getByRole("button", { name: /^Status: /u });
  const priority = line.getByRole("button", { name: /^Priority: /u });
  const choose = async (name: string) => {
    await status.click();
    await page.getByRole("menuitem", { name }).click();
  };
  const slow = await holdNext(page, /\/v1\/tasks\/\d+$/u, "PATCH");
  await status.click({ timeout: 60_000 });
  await page.getByRole("menuitem", { name: "Doing" }).click();

  await expect(status).toBeDisabled();
  await expect(priority).toBeDisabled();
  // Pressed all the same, nothing opens.
  await status.click({ force: true });
  await expect(page.getByRole("menuitem", { name: "Done" })).toHaveCount(0);

  slow.pass();
  await expect(status).toBeEnabled();
  await expect(status).toHaveAccessibleName(/^Status: Doing/u);
  await choose("Manual review");
  await expect.poll(saved).toBe("review");
  await expect(status).toHaveAccessibleName(/^Status: Manual review/u);
  // Still open: it stays in the list the page opens on.
  await expect(page.getByText("Moved to Manual review")).toBeVisible();
  await choose("Done");
  await expect.poll(saved).toBe("done");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(saved).toBe("review");
});

test("a new task being sent is one resting form, until it is made or refused", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const title = `once ${Date.now().toString(36)}`;
  await page.goto("/tasks");
  const open = () => page.getByRole("button", { name: "New task" }).click();
  const field = page.getByRole("textbox", { name: "Title" });
  const details = page.getByRole("textbox", { name: "Task details" });
  const priority = page.getByRole("button", { name: /^Priority: /u }).last();
  const create = page.getByRole("button", { name: "Create task" });
  const close = page.getByRole("button", { name: "Close panel" });
  const file = page.getByRole("complementary").getByText("kept-note.txt");
  const sendLeaveAndReturn = async () => {
    await create.click();
    await close.click();
    await expect(field).toHaveCount(0);
    await open();
    await expect(field).toHaveValue(title);
    await expect(field).not.toBeEditable();
    await expect(create).toBeDisabled();
  };

  await test.step("refused: everything is back and can be changed", async () => {
    const slow = await holdNext(page, /\/v1\/tasks$/u, "POST");
    await open();
    await field.fill(title);
    await details.fill("the details");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: /attach/iu }).click();
    await (
      await chooser
    ).setFiles({
      name: "kept-note.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("kept"),
    });
    await expect(file).toBeVisible();
    await expect(create).toBeEnabled();
    await priority.click();
    await page.getByRole("menuitem", { name: "High" }).click();
    await sendLeaveAndReturn();
    slow.refuse();
    await expect(field).toBeEditable();
    await expect(field).toHaveValue(title);
    await expect(details).toContainText("the details");
    await expect(file).toBeVisible();
    await expect(priority).toHaveAccessibleName("Priority: High");
  });

  await test.step("made: the form is empty", async () => {
    const slow = await holdNext(page, /\/v1\/tasks$/u, "POST");
    await sendLeaveAndReturn();
    slow.pass();
    await expect(field).toHaveValue("");
    await expect(details).not.toContainText("the details");
    await expect(file).toHaveCount(0);
    await expect(field).toBeEditable();
    await expect(
      page.getByRole("button", { name: title, exact: true }),
    ).toHaveCount(1);
  });
});

test("a new release does not wipe the details of a task put aside", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/tasks");
  await page.getByRole("button", { name: "New task" }).click();
  const details = page.getByRole("textbox", { name: "Task details" });
  await details.click();
  await page.keyboard.type("Ask for the invoices first");
  // Closed: from now on the words are only in the page's memory.
  await page.getByRole("button", { name: "Close panel" }).click();
  await expect(details).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as { stillHere: boolean }).stillHere = true;
    // What the browser reports when a release took a screen's file away.
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  });
  // The next change of page is where a waiting release is taken.
  await page.getByRole("link", { name: "Orders", exact: true }).first().click();
  await expect(page).toHaveURL(/\/orders/u);
  await page.waitForTimeout(1000);
  expect(
    await page.evaluate(
      () => (window as unknown as { stillHere?: boolean }).stillHere,
    ),
  ).toBe(true);
});

test("a number key takes the choice at that place, and does not leave the page", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const title = `keys ${Date.now().toString(36)}`;
  await page.request.post(`${API}/tasks`, { data: { title } });
  await page.goto(`/tasks?q=${encodeURIComponent(title)}`);
  const status = page
    .getByRole("listitem")
    .filter({ hasText: title })
    .getByRole("button", { name: /^Status: /u });
  await status.click({ timeout: 60_000 });
  const second = page.getByRole("menuitem").nth(1);
  const name = (await second.innerText()).split("\n")[0]!;
  await page.keyboard.press("2");
  // The app's own number keys open a page a moment later.
  await page.waitForTimeout(1_000);
  await expect(status).toHaveAccessibleName(
    new RegExp(`^Status: ${name}`, "u"),
  );
  await expect(page).toHaveURL(/\/tasks/u);
});

test("Create task pressed twice in one instant makes one task", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const title = `twice ${Date.now().toString(36)}`;
  let sent = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/v1\/tasks$/u.test(request.url()))
      sent += 1;
  });
  await page.goto("/tasks");
  await page.getByRole("button", { name: "New task" }).click();
  await page.getByRole("textbox", { name: "Title" }).fill(title);
  await page
    .getByRole("button", { name: "Create task" })
    .evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
  await expect(
    page.getByRole("listitem").filter({ hasText: title }),
  ).toHaveCount(1);
  expect(sent).toBe(1);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the comment box stays while a smiley or a file is picked, and folds on a press on the task", async ({
    page,
    academy,
  }) => {
    await academy.signInAsAdmin();
    const title = `phone ${Date.now().toString(36)}`;
    const made = await page.request.post(`${API}/tasks`, { data: { title } });
    const id = (await made.json()).data.task.id as string;
    await page.goto(`/tasks/${id}`);
    const line = page.getByRole("button", { name: "Write a comment…" });
    const box = page.getByRole("textbox", { name: "Comment" });
    const heading = page.getByRole("heading", { name: title });

    await line.click({ timeout: 60_000 });
    await page.getByRole("button", { name: "Insert emoji" }).click();
    // The smiley window stands outside the box: the box waits for it.
    await page.waitForTimeout(1_000);
    await expect(box).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(box).toBeVisible();

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: /attach/iu }).click();
    const picking = await chooser;
    // A phone takes the focus away while its file or camera window is up.
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.waitForTimeout(500);
    await picking.setFiles({
      name: "from-phone.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("kept"),
    });
    await expect(page.getByText("from-phone.txt")).toBeVisible();

    // With something in it, a press on the task leaves it open.
    await heading.click();
    await expect(box).toBeVisible();
    await page.getByRole("button", { name: /^Remove/u }).click();
    await heading.click();
    await expect(line).toBeVisible();
    await expect(box).toHaveCount(0);
  });
});

test("a person kept in the Forward window cannot be sent to once they have the task", async ({
  page,
  academy,
}) => {
  const label = `fwd${Date.now().toString(36)}`;
  const member = await academy.createLearner(label);
  await academy.signInAsAdmin();
  const role = await page.request.post(`${API}/team/roles`, {
    data: { name: `Role of ${label}`, permissions: ["tasks.read"] },
  });
  await page.request.put(`${API}/team/members/${member.userId}/roles`, {
    data: { roleIds: [(await role.json()).data.id] },
  });
  const made = await page.request.post(`${API}/tasks`, {
    data: { title: label },
  });
  await page.goto(`/tasks/${(await made.json()).data.task.id}`);
  const forward = page.getByRole("button", { name: "Forward", exact: true });
  const window = page.getByRole("dialog", { name: "Forward this task" });
  const send = window.locator("button[type=submit]");

  await forward.click({ timeout: 60_000 });
  await window.getByText(member.displayName).click();
  await expect(send).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(window).toHaveCount(0);
  // Closing kept the person: without this the last line proves nothing.
  await forward.click();
  await expect(send).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(window).toHaveCount(0);

  // Meanwhile it is given to that person from the panel.
  await page
    .getByRole("complementary")
    .getByRole("button", { name: /^Assigned to: /u })
    .click();
  await page
    .getByRole("menuitem", { name: member.displayName })
    .or(page.getByRole("menuitemradio", { name: member.displayName }))
    .click();
  await expect(
    page
      .getByRole("complementary")
      .getByRole("button", { name: /^Assigned to: /u }),
  ).toContainText(member.displayName);

  await forward.click();
  await expect(window).toBeVisible();
  await expect(send).toBeDisabled();
});

for (const width of [1440, 390]) {
  test(`at ${width}, a press on empty space keeps the Forward window, Escape closes only it, another control closes it`, async ({
    page,
    academy,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await academy.signInAsAdmin();
    const title = `window ${Date.now().toString(36)}`;
    const made = await page.request.post(`${API}/tasks`, { data: { title } });
    await page.goto(`/tasks/${(await made.json()).data.task.id}`);
    const forward = page.getByRole("button", { name: "Forward", exact: true });
    const window = page.getByRole("dialog", { name: "Forward this task" });
    const heading = page.getByRole("heading", { name: title });

    await forward.click({ timeout: 60_000 });
    await expect(window).toBeVisible();
    await heading.click();
    // Long enough for the window to be gone, had the press closed it.
    await page.waitForTimeout(500);
    await expect(window).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(window).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(heading).toBeVisible();

    await forward.click();
    await expect(window).toBeVisible();
    await page
      .getByRole("textbox", { name: "Comment" })
      .or(page.getByRole("button", { name: "Write a comment…" }))
      .click();
    await expect(window).toHaveCount(0);
  });
}

test("a half-made new task is still there after a reload, until Cancel", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/tasks");
  const open = () => page.getByRole("button", { name: "New task" }).click();
  const panel = page.getByRole("complementary");
  const title = panel.getByRole("textbox", { name: "Title" });
  const details = panel.getByRole("textbox", { name: "Task details" });
  const person = panel.getByRole("button", { name: /^Assign to: /u });
  const day = panel.getByRole("button", { name: /^Due: /u });
  const priority = panel.getByRole("button", { name: /^Priority: /u });
  const choose = async (field: typeof person, name: RegExp) => {
    await field.click();
    await page
      .getByRole("menuitem", { name })
      .or(page.getByRole("menuitemradio", { name }))
      .first()
      .click();
  };

  await open();
  await title.fill("Half made");
  await details.click();
  await page.keyboard.type("Ask for the invoices");
  await choose(person, /Nobody/u);
  await choose(day, /Tomorrow/u);
  await choose(priority, /High/u);

  await page.goto("/tasks");
  await open();
  await expect(title).toHaveValue("Half made");
  await expect(details).toContainText("Ask for the invoices");
  await expect(person).toHaveAccessibleName("Assign to: Nobody yet");
  await expect(day).toHaveAccessibleName("Due: Tomorrow");
  await expect(priority).toHaveAccessibleName("Priority: High");

  await panel.getByRole("button", { name: "Cancel" }).click();
  await page.goto("/tasks");
  await open();
  await expect(title).toHaveValue("");
  await expect(details).not.toContainText("Ask for the invoices");
  await expect(priority).toHaveAccessibleName("Priority: Medium");
});

test("an Undo message that goes unused leaves the keyboard in the list", async ({
  page,
  academy,
}) => {
  const label = `gone${Date.now().toString(36)}`;
  await academy.signInAsAdmin();
  await page.request.post(`${API}/tasks`, { data: { title: label } });
  await page.goto(`/tasks?q=${label}`);
  await page
    .getByRole("button", { name: /^Status: /u })
    .first()
    .click({ timeout: 60_000 });
  await page
    .getByRole("menuitem", { name: "Done" })
    .or(page.getByRole("menuitemradio", { name: "Done" }))
    .click();
  // The task left the list; nobody presses Undo.
  const undo = page.getByRole("button", { name: "Undo" });
  await undo.focus();
  await expect(undo).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator("[data-new-task]")).toBeFocused();
});

test("a comment being edited waits through a reload, until saved, cancelled or deleted", async ({
  page,
  academy,
}) => {
  // Many reloads: more than one test's usual time on a busy machine.
  test.slow();
  await academy.signInAsAdmin();
  const made = await page.request.post(`${API}/tasks`, {
    data: { title: "Keep my edit" },
  });
  const taskId = (await made.json()).data.task.id;
  const comments = `${API}/tasks/${taskId}/comments`;
  const added = await page.request.post(comments, {
    data: { content: "First words" },
  });
  const commentId = (await added.json()).data.comments[0].id;

  const panel = page.getByRole("complementary");
  const box = panel.getByRole("textbox", { name: "Edit comment" });
  const edit = async () => {
    await panel
      .getByRole("button", { name: "More for this comment" })
      .click({ timeout: 60_000 });
    await page.getByRole("menuitem", { name: "Edit comment" }).click();
  };

  await page.goto(`/tasks/${taskId}`);
  await edit();
  await box.fill("Better words");
  await page.reload();
  await expect(box).toHaveValue("Better words", { timeout: 60_000 });
  await panel.getByRole("button", { name: "Close panel" }).click();
  await page.goto(`/tasks/${taskId}`);
  await expect(box).toHaveValue("Better words", { timeout: 60_000 });

  await panel.getByRole("button", { name: "Cancel" }).click();
  await page.reload();
  await edit();
  await expect(box).toHaveValue("First words");
  await box.fill("Saved words");
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(box).toHaveCount(0);
  await page.reload();
  await expect(panel.getByText("Saved words")).toBeVisible({ timeout: 60_000 });
  await expect(box).toHaveCount(0);

  // Deleted by someone while the edit waits: no box.
  await edit();
  await box.fill("Words for a comment about to go");
  await page.request.delete(`${comments}/${commentId}`);
  await page.reload();
  await expect(panel.getByRole("region", { name: "Activity" })).toBeVisible({
    timeout: 60_000,
  });
  await expect(box).toHaveCount(0);
});

/** A new task with this title, open in its panel. */
async function openNewTask(page: Page, title: string) {
  const made = await page.request.post(`${API}/tasks`, { data: { title } });
  const id = (await made.json()).data.task.id as string;
  await page.goto(`/tasks/${id}`);
  await expect(page.getByRole("heading", { name: title })).toBeVisible({
    timeout: 60_000,
  });
  return id;
}

test("a tag written in a comment is shown as typed, never run", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const made = await page.request.post(`${API}/tasks`, {
    data: { title: `tags ${Date.now().toString(36)}` },
  });
  const id = (await made.json()).data.task.id as string;
  for (const content of [
    "wrap it in <div> please, not the <script> tag",
    "<section>",
    '<img src=x onerror="window.ran = 1">',
    "<script>window.ran = 1</script>",
    "[press](javascript:window.ran=1)",
  ])
    await page.request.post(`${API}/tasks/${id}/comments`, {
      data: { content },
    });

  await page.goto(`/tasks/${id}`);
  const panel = page.getByRole("complementary");
  for (const typed of [
    "wrap it in <div> please, not the <script> tag",
    "<section>",
    '<img src=x onerror="window.ran = 1">',
    "<script>window.ran = 1</script>",
  ])
    await expect(panel.getByText(typed, { exact: true })).toBeVisible({
      timeout: 60_000,
    });
  await panel.getByText("press", { exact: true }).click();
  expect(await page.evaluate(() => "ran" in window)).toBe(false);
});

test("a day gone by is refused at the date field, which stays open", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await openNewTask(page, `past ${Date.now().toString(36)}`);
  const due = page
    .getByRole("complementary")
    .getByRole("button", { name: /^Due: /u });
  await due.click();
  // The menu takes the keyboard once it is open: typing waits for that.
  await expect(
    page.getByRole("menuitem").and(page.locator(":focus")),
  ).toHaveCount(1);
  const field = page.getByLabel("Another day");
  await field.focus();
  await page.keyboard.type("01012020");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Pick today or later.");
  await expect(field).toBeVisible();
  await expect(due).toHaveAccessibleName("Due: No due day");
  // The next choice from the picker is taken.
  const later = new Date(Date.now() + 10 * 86_400_000);
  await field.fill(later.toISOString().slice(0, 10));
  await expect(due).not.toHaveAccessibleName("Due: No due day");
  // The day it already has is no choice: sent again, it would put back a day
  // that someone else has changed meanwhile.
  await page.waitForTimeout(1_000);
  let sent = 0;
  page.on("request", (request) => {
    if (request.method() === "PATCH") sent += 1;
  });
  await due.click();
  await expect(
    page.getByRole("menuitem").and(page.locator(":focus")),
  ).toHaveCount(1);
  await field.press("Enter");
  await expect(field).toBeHidden();
  await page.waitForTimeout(1_000);
  expect(sent).toBe(0);

  // Left with Tab, the reason is still there to read; Escape closes.
  await due.click();
  await expect(
    page.getByRole("menuitem").and(page.locator(":focus")),
  ).toHaveCount(1);
  await field.focus();
  await page.keyboard.type("01012020");
  for (let press = 0; press < 5; press++) await page.keyboard.press("Tab");
  await page.waitForTimeout(500);
  await expect(page.getByRole("alert")).toHaveText("Pick today or later.");
  await expect(field).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
  expect(sent).toBe(0);
});

test("Tab stays inside the Delete window", async ({ page, academy }) => {
  await academy.signInAsAdmin();
  await openNewTask(page, `tab ${Date.now().toString(36)}`);
  await page
    .getByRole("complementary")
    .getByRole("button", { name: /^More/u })
    .click();
  await page.getByRole("menuitem", { name: "Delete task" }).click();
  const window = page.getByRole("dialog", { name: "Delete this task?" });
  await expect(window).toBeVisible();
  const inside = () =>
    window.evaluate((node) => node.contains(document.activeElement));
  await expect.poll(inside).toBe(true);
  for (let press = 0; press < 5; press++) await page.keyboard.press("Tab");
  await expect(window).toBeVisible();
  expect(await inside()).toBe(true);
  // Also after a press on its own words.
  await window.getByText("Delete this task?").click();
  await page.keyboard.press("Shift+Tab");
  await expect(window).toBeVisible();
  expect(await inside()).toBe(true);
  await page.keyboard.press("Escape");
  await expect(window).toHaveCount(0);
  await expect(
    page.getByRole("complementary", { name: "Task details" }),
  ).toBeVisible();
});
