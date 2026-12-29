/**
 * The staff Live page loses nothing and says nothing untrue: a meeting closed
 * while it is being made is made once, what is typed survives a picture's
 * upload and the end of the sign-in, and the lists and the bar tell what is so.
 */
import type { BrowserContext, Page } from "@playwright/test";
import type {
  Meeting,
  WorkshopAdmin,
  WorkshopHomeList,
  WorkshopTimelineResponse,
} from "@veolms/contracts";

import { API } from "./support/chatFiles";
import { CONTROL_URL, PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const HOUR = 60 * 60_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: true });
const titleField = (page: Page) => page.getByLabel(/^Title/u);
const kind = (page: Page, name: string) =>
  page
    .getByRole("tablist", { name: "Meetings or workshops" })
    .getByRole("tab", { name: new RegExp(`^${name}`, "u") });
const statusFilter = (page: Page, chosen: string) =>
  button(page, `Status filter: ${chosen}`);
const statusRow = (page: Page, name: string) =>
  page.locator("label").filter({
    has: page.getByRole("checkbox", { name: new RegExp(`^${name}`, "u") }),
  });

async function create<Made>(page: Page, path: string, data: object) {
  const answer = await page.request.post(`${API}${path}`, { data });
  expect(answer.ok(), await answer.text()).toBe(true);
  return (await answer.json()).data as Made;
}
const meet = (page: Page, title: string, more: object = {}) =>
  create<Meeting>(page, "/meetings", {
    title,
    timeZone: "Asia/Kolkata",
    ...more,
  });
const draft = (page: Page, title: string, starts: number[] = []) =>
  create<WorkshopAdmin>(page, "/workshops/admin", {
    title,
    summary: "A live session.",
    sessions: starts.map((hours) => ({
      startsAt: at(hours),
      endsAt: at(hours + 1),
      timeZone: "Asia/Kolkata",
      delivery: "live",
    })),
  });
async function timeline(page: Page, query: string) {
  const answer = await page.request.get(
    `${API}/workshops/admin/timeline?${query}`,
  );
  return (await answer.json()).data as WorkshopTimelineResponse;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};
const picture = (bytes = 100) => ({
  name: "board.png",
  mimeType: "image/png",
  buffer: Buffer.alloc(bytes),
});
/** Storage takes an upload; its picture is ready once `ready` is called. */
async function slowPictures(context: BrowserContext) {
  let ready = () => {};
  const made = new Promise<void>((resolve) => (ready = resolve));
  await context.route("http://127.0.0.1:9/**", async (route) => {
    const request = route.request();
    if (request.method() === "PUT")
      await fetch(`${CONTROL_URL}/storage/uploads`, {
        method: "POST",
        body: JSON.stringify({ url: request.url() }),
      });
    await route.fulfill({ status: 200, headers: CORS });
  });
  await context.route(
    `http://127.0.0.1:${PORTS.cdn}/public/thumbnails/**`,
    async (route) => {
      await made;
      await route.fulfill({
        status: 200,
        headers: { ...CORS, "Content-Type": "image/png" },
      });
    },
  );
  return ready;
}

test.beforeEach(async ({ page, academy }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
});

test("a meeting whose panel is closed while it is being made is made once, and the next form is empty", async ({
  page,
}) => {
  const title = `once${Date.now().toString(36)}`;
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(/\/v1\/meetings$/u, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.fallback();
  });
  await page.goto("/workshops?meeting=new");
  const name = page.getByLabel("Name (optional)");
  await name.fill(title);
  await button(page, "Create and get link").click();
  // Cancel would not stop it, so it is not offered meanwhile.
  await expect(button(page, "Cancel")).toBeDisabled();
  await button(page, "Close panel").click();
  await page
    .getByRole("dialog", { name: "Still saving" })
    .getByRole("button", { name: "Leave" })
    .click();
  await expect(name).toBeHidden();
  // Opened again while the first is still on its way.
  await button(page, "New meeting").click();
  await expect(name).toHaveValue("");
  letGo();
  await expect
    .poll(
      async () => (await timeline(page, `kind=meeting&search=${title}`)).total,
    )
    .toBe(1);
  await expect(name).toBeVisible();
  await expect(name).toHaveValue("");
});

test("a meeting that could not be made after its panel was closed says so, and its form is kept", async ({
  page,
}) => {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(/\/v1\/meetings$/u, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held;
    return route.abort();
  });
  await page.goto("/workshops?meeting=new");
  const name = page.getByLabel("Name (optional)");
  await name.fill("Not made yet");
  await button(page, "Create and get link").click();
  await button(page, "Close panel").click();
  await page
    .getByRole("dialog", { name: "Still saving" })
    .getByRole("button", { name: "Leave" })
    .click();
  await expect(name).toBeHidden();
  letGo();
  await expect(page.getByText(/^The meeting was not made\./u)).toBeVisible();
  await button(page, "New meeting").click();
  await expect(name).toHaveValue("Not made yet");
});

for (const [what, address, field, make] of [
  [
    "meeting",
    "/workshops?meeting=new",
    "Name (optional)",
    "Create and get link",
  ],
  ["workshop", "/workshops/new", /^Title/u, "Create draft"],
] as const)
  test(`a new ${what} waits for its picture, and keeps what is typed meanwhile`, async ({
    page,
    context,
  }) => {
    const title = `pic${what}${Date.now().toString(36)}`;
    const ready = await slowPictures(context);
    await page.goto(address);
    const name = page.getByLabel(field);
    await name.fill("Before the picture");
    await page.getByLabel("Picture file").setInputFiles(picture());
    await expect(page.getByText("Uploading…")).toBeVisible();
    await name.fill(title);
    await expect(button(page, make)).toBeDisabled();
    // Closing would lose the picture, so it asks.
    await button(page, "Close panel").click();
    await page
      .getByRole("dialog", { name: "Stop the upload?" })
      .getByRole("button", { name: "Stay" })
      .click();
    ready();
    await expect(page.getByText("Your picture")).toBeVisible();
    await expect(name).toHaveValue(title);
    await button(page, make).click();
    await expect
      .poll(async () => {
        const list = await timeline(page, `kind=${what}&search=${title}`);
        return Boolean(list.items[0]?.coverUrl);
      })
      .toBe(true);
  });

test("Enter in the search for people adds the first one found", async ({
  page,
  academy,
}) => {
  const { email } = await academy.createLearner("entered");
  await page.goto("/workshops?meeting=new");
  await button(page, "Add people").click();
  const find = page.getByLabel("Find people by name or email");
  await find.fill(email);
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await find.press("Enter");
  await expect(find).toHaveValue("");
  await expect(page.getByRole("checkbox")).toBeChecked();
  await button(page, "Add 1").click();
  await expect(button(page, /^People: /u)).toBeVisible();
});

test("a picture that is refused says why", async ({ page }) => {
  await page.goto("/workshops/new");
  const file = page.getByLabel("Picture file");
  await file.setInputFiles(picture(9 * 1024 * 1024));
  await expect(page.getByText("Keep the image under 8 MB.")).toBeVisible();
  await file.setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("notes"),
  });
  await expect(
    page.getByText("Choose an image file (JPG, PNG or WebP)."),
  ).toBeVisible();
});

test("a change that is not saved is still there when the sign-in ends and starts again", async ({
  page,
  context,
  academy,
}) => {
  const { id } = await draft(page, "Named at first");
  await page.clock.install();
  await page.goto(`/workshops/${id}/edit?tab=edit`);
  await titleField(page).fill("Typed before the sign-in ended");
  await context.clearCookies();
  // The page looks again who is signed in: nobody.
  const asked = page.waitForResponse(/\/v1\/auth\/me$/u);
  await page.clock.fastForward(6 * 60_000);
  await context.setOffline(true);
  await page.waitForTimeout(500);
  await context.setOffline(false);
  await asked;
  await expect(titleField(page)).toBeHidden();
  await academy.signInAsAdmin();
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`/workshops/${id}/edit?tab=edit`);
  await expect(titleField(page)).toHaveValue("Typed before the sign-in ended");
});

test("Meetings and Workshops switch at once with an item open, and staying keeps each one's status", async ({
  page,
}) => {
  const label = `swap${Date.now().toString(36)}`;
  await draft(page, label);
  await page.goto("/team");
  await page.getByRole("link", { name: "Live", exact: true }).first().click();
  await kind(page, "Workshops").click();
  await statusFilter(page, "Status").click();
  await statusRow(page, "Draft").click();
  await button(page, "Done").click();
  await button(page, label).click();
  await expect(button(page, "Close panel")).toBeVisible();

  await kind(page, "Meetings").click();
  await expect(button(page, "Close panel")).toHaveCount(0);
  await expect(kind(page, "Meetings")).toHaveAttribute("aria-selected", "true");
  await expect(statusFilter(page, "Status")).toBeVisible();
  await kind(page, "Workshops").click();
  await expect(statusFilter(page, "Draft")).toBeVisible();

  // Pressed one after the other: the last one counts.
  await button(page, label).click();
  await expect(button(page, "Close panel")).toBeVisible();
  await page.evaluate(() => {
    const [meetings, workshops] = document.querySelectorAll<HTMLElement>(
      '[aria-label="Meetings or workshops"] [role=tab]',
    );
    meetings!.click();
    workshops!.click();
  });
  await expect(button(page, "Close panel")).toHaveCount(0);
  await expect(kind(page, "Workshops")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(statusFilter(page, "Draft")).toBeVisible();

  await button(page, label).click();
  await button(page, "Edit").click();
  await titleField(page).fill("Not saved");
  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  await kind(page, "Meetings").click();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(titleField(page)).toHaveValue("Not saved");
  await expect(statusFilter(page, "Draft")).toBeVisible();
  await kind(page, "Meetings").click();
  await question.getByRole("button", { name: "Leave" }).click();
  await expect(kind(page, "Meetings")).toHaveAttribute("aria-selected", "true");
  await expect(statusFilter(page, "Status")).toBeVisible();
  // The switch is no stop for Back.
  await page.goBack();
  await expect(page).toHaveURL(/\/team/u);
});

test("ticked statuses stay when the window gets narrow while the list is open", async ({
  page,
}) => {
  await page.goto("/workshops?kind=workshops");
  await statusFilter(page, "Status").click();
  await statusRow(page, "Draft").click();
  await page.setViewportSize({ width: 780, height: 900 });
  await expect(page.getByRole("checkbox", { name: /^Draft/u })).toBeChecked();
  await button(page, "Done").click();
  await expect(statusFilter(page, "Draft")).toBeVisible();
});

test("a cancelled meeting does not ask about a name that was typed and not saved", async ({
  page,
}) => {
  const title = `off${Date.now().toString(36)}`;
  const { workshop } = await meet(page, title, { startsAt: at(48) });
  await page.goto(`/workshops?meeting=${workshop.id}`);
  const more = button(page, "More for this meeting");
  await more.click();
  await page.getByRole("menuitem", { name: "Change name or time" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Other");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Change meeting" }),
  ).toBeHidden();
  await page.waitForFunction(
    () => !window.history.state?.__veolmsOverlayHistoryEntry,
  );
  await more.click();
  await page.getByRole("menuitem", { name: "Cancel meeting" }).click();
  await page
    .getByRole("dialog", { name: /^Cancel/u })
    .getByRole("button", { name: /^Cancel (the )?meeting|^Cancel and tell/u })
    .click();
  await expect(page.getByText("Meeting cancelled.")).toBeVisible();
  await expect(button(page, "Close panel")).toHaveCount(0);
});

test("a draft whose day has passed shows that day, and a room opened early has no start behind it", async ({
  page,
}) => {
  const label = `day${Date.now().toString(36)}`;
  await draft(page, label, [-30]);
  await page.goto(`/workshops?kind=workshops&q=${label}`);
  const row = page.getByRole("listitem").filter({ hasText: label });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("No day yet");

  await meet(page, label, { startsAt: at(0.2) });
  // Its host has opened the room before the time.
  await page.route(/\/workshops\/admin\/timeline\?/u, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: WorkshopTimelineResponse };
    for (const { session } of body.data.items)
      if (session) session.state = "live";
    await route.fulfill({ response, json: body });
  });
  await page.goto(`/workshops?q=${label}`);
  await expect(row).toContainText("Now");
  await expect(row).not.toContainText("since");
});

test("the bar puts a running call before a room that nobody has opened yet", async ({
  page,
}) => {
  const label = `bar${Date.now().toString(36)}`;
  await meet(page, `${label} any`, { startsAt: at(1) });
  await page.route(/\/workshops\/me\/home/u, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: WorkshopHomeList };
    const [card] = body.data.items;
    body.data.items = (["waits", "runs"] as const).map((name) => ({
      ...card!,
      title: `${label} ${name}`,
      sessionId: crypto.randomUUID(),
      startsAt: at(name === "runs" ? -0.1 : -0.2),
      endsAt: at(1),
      state: name === "runs" ? "live" : "join_open",
    }));
    await route.fulfill({ response, json: body });
  });
  await page.goto("/workshops");
  const bar = page.getByRole("region", { name: "On now or next" });
  await expect(bar).toContainText(`${label} runs`);
  await button(page, "Next one").click();
  await expect(bar).toContainText(`${label} waits`);
});

test("one that ends between two parts of the list stands there once, where it is now", async ({
  page,
}) => {
  const label = `part${Date.now().toString(36)}`;
  for (const [name, hours] of [
    ["one", 30],
    ["two", 31],
    ["three", 32],
  ] as const)
    await meet(page, `${label} ${name}`, { startsAt: at(hours) });
  // Two parts; the first one has ended before the second is asked for.
  await page.route(/\/workshops\/admin\/timeline\?/u, async (route) => {
    const url = new URL(route.request().url());
    const later = url.searchParams.get("offset") === "2";
    url.searchParams.set("offset", "0");
    const response = await route.fetch({ url: url.href });
    const body = (await response.json()) as { data: WorkshopTimelineResponse };
    const [one, two, three] = body.data.items;
    if (three) {
      body.data.items = later
        ? [three, { ...one!, session: { ...one!.session!, state: "ended" } }]
        : [one!, two!];
      body.data.nextOffset = later ? null : 2;
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto(`/workshops?q=${label}`);
  const rows = page.getByRole("listitem").filter({ hasText: label });
  await expect(rows).toHaveCount(2, { timeout: 60_000 });
  await button(page, /^Show more/u).click();
  await expect(rows).toHaveText([/two/u, /three/u, /one/u]);
});

test("a deleted workshop is not shown again at its old address, and is not asked for while it closes", async ({
  page,
}) => {
  const label = `gone${Date.now().toString(36)}`;
  const { id } = await draft(page, label);
  // Its own address stands further back: opened, then another section.
  await page.goto(`/workshops/${id}/edit?kind=workshops`);
  await expect(button(page, "Edit")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("link", { name: "Team", exact: true }).first().click();
  await expect(page).toHaveURL(/\/team/u);
  await page.getByRole("link", { name: "Live", exact: true }).first().click();
  await kind(page, "Workshops").click();
  await button(page, label).click();
  await expect(button(page, "Edit")).toBeVisible();
  const asked: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "GET" &&
      request.url().endsWith(`/workshops/admin/${id}`)
    )
      asked.push(request.url());
  });
  await button(page, "More for this workshop").click();
  await page.getByRole("menuitem", { name: /^Delete/u }).click();
  await page
    .getByRole("dialog", { name: /^Delete/u })
    .getByRole("button", { name: /^Delete/u })
    .click();
  await expect(page.getByText("Workshop deleted.")).toBeVisible();
  await expect(button(page, "Close panel")).toHaveCount(0);
  await expect(page).toHaveURL(/\/workshops\?/u);
  expect(asked).toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL(/\/team/u);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(id, "u"));
  await expect(page.getByText(/load this workshop/u)).toBeVisible();
  await expect(button(page, "Edit")).toHaveCount(0);
});

test("when two new meetings fail one after the other, the newer text is kept", async ({
  page,
}) => {
  const fail = new Map<string, () => void>();
  await page.route(/\/v1\/meetings$/u, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const { title } = route.request().postDataJSON() as { title: string };
    await new Promise<void>((resolve) => fail.set(title, resolve));
    return route.abort();
  });
  await page.goto("/workshops?meeting=new");
  const name = page.getByLabel("Name (optional)");
  const notMade = page.getByText(/^The meeting was not made\./u);
  for (const title of ["The older one", "The newer one"]) {
    await name.fill(title);
    await button(page, "Create and get link").click();
    await button(page, "Close panel").click();
    await page
      .getByRole("dialog", { name: "Still saving" })
      .getByRole("button", { name: "Leave" })
      .click();
    await expect(name).toBeHidden();
    if (title === "The older one") {
      await button(page, "New meeting").click();
      await expect(name).toHaveValue("");
    }
  }
  const failed = (title: string) => {
    const gone = page.waitForEvent("requestfailed", (request) =>
      Boolean(request.postData()?.includes(title)),
    );
    fail.get(title)!();
    return gone;
  };
  await failed("The older one");
  await expect(notMade).toBeVisible();
  await failed("The newer one");
  await page.waitForTimeout(500);
  await button(page, "New meeting").click();
  await expect(name).toHaveValue("The newer one");
});

test("the bar does not say that a room opened early has started at a time still to come", async ({
  page,
}) => {
  const label = `early${Date.now().toString(36)}`;
  await meet(page, label, { startsAt: at(0.2) });
  await page.route(/\/workshops\/me\/home/u, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: WorkshopHomeList };
    body.data.items = body.data.items
      .filter(({ title }) => title === label)
      .map((card) => ({ ...card, state: "live" }));
    await route.fulfill({ response, json: body });
  });
  await page.goto("/workshops");
  const bar = page.getByRole("region", { name: "On now or next" });
  await expect(bar).toContainText(label, { timeout: 60_000 });
  await expect(bar).toContainText("Live now");
  await expect(bar).not.toContainText("started");
});

for (const [what, address, label, make, post] of [
  [
    "workshop",
    "/workshops/new",
    /^Title/u,
    "Create draft",
    /\/v1\/workshops\/admin$/u,
  ],
  [
    "meeting",
    "/workshops?meeting=new",
    "Name (optional)",
    "Create and get link",
    /\/v1\/meetings$/u,
  ],
] as const)
  test(`a new ${what} that is made while the next page still opens does not bring you back`, async ({
    page,
  }) => {
    let save = () => {};
    const saving = new Promise<void>((resolve) => (save = resolve));
    await page.route(post, async (route) => {
      if (route.request().method() === "POST") await saving;
      await route.fallback();
    });
    await page.goto(address);
    await page.getByLabel(label).fill("Left on a slow line");
    // A slow line: the code of the next page is long on its way.
    let open = () => {};
    const opening = new Promise<void>((resolve) => (open = resolve));
    let asked = false;
    await page.route(/students/iu, async (route) => {
      if (route.request().resourceType() === "script") {
        asked = true;
        await opening;
      }
      await route.fallback();
    });
    await button(page, make).click();
    await page.getByRole("link", { name: "Students", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Still saving" })
      .getByRole("button", { name: "Leave" })
      .click();
    await expect.poll(() => asked).toBe(true);
    const made = page.waitForResponse(
      (answer) =>
        post.test(answer.url()) && answer.request().method() === "POST",
    );
    save();
    expect((await made).ok()).toBe(true);
    // Being brought back would come just after.
    await page.waitForTimeout(2_000);
    open();
    await expect(page).toHaveURL(/\/students$/u, { timeout: 60_000 });
    await expect(
      page.getByRole("heading", { name: "Students", level: 1 }),
    ).toBeVisible({ timeout: 60_000 });
  });
