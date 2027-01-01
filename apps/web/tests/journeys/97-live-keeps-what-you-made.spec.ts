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
import { stubVideoUpload, VIDEO_FILE } from "./support/videoUploadStub";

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
  await expect(page.getByText("Meeting cancelled")).toBeVisible();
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
  // The menu leads back to the workshop that was open.
  await expect(page).toHaveURL(new RegExp(id, "u"));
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
  const startsAt = at(0.2);
  await meet(page, label, { startsAt });
  await page.route(/\/workshops\/me\/home/u, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: WorkshopHomeList };
    // The bar gets the eight soonest: this one may not be among them.
    body.data.items = body.data.items
      .slice(0, 1)
      .map((card) => ({ ...card, title: label, startsAt, state: "live" }));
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

const more = (page: Page) => button(page, "More for this workshop");
const publish = (page: Page, id: string) =>
  create(page, `/workshops/admin/${id}/publish`, { announce: false });
const openWorkshop = async (page: Page, id: string) => {
  await page.goto(`/workshops/${id}/edit?kind=workshops`);
  await expect(more(page)).toBeVisible({ timeout: 60_000 });
};
/** Holds the requests of a kind until `letGo` is called. */
async function hold(page: Page, method: string, path: RegExp) {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(path, async (route) => {
    if (route.request().method() === method) await held;
    await route.fallback();
  });
  return letGo;
}
/** "No" rests, and neither Escape nor a press outside puts the window away. */
async function staysWhileSent(page: Page, title: string, no: string) {
  const asked = page.getByRole("dialog", { name: title });
  await expect(asked.getByRole("button", { name: no })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("heading", { name: "Live", level: 1 }).click();
  // It would close within this time.
  await page.waitForTimeout(500);
  await expect(asked).toBeVisible();
  await expect(button(page, "Close panel")).toBeVisible();
}

for (const [what, title, no, yes, method, path, done] of [
  [
    "Publishing",
    "Publish this workshop?",
    "Not now",
    "Publish",
    "POST",
    /\/publish$/u,
    "Published. Learners can see it now.",
  ],
  [
    "Cancelling",
    "Cancel this workshop?",
    "Keep it",
    "Cancel workshop",
    "POST",
    /\/cancel$/u,
    "Workshop cancelled",
  ],
  [
    "Emailing",
    "Email the details",
    "Not now",
    "Send email",
    "POST",
    /\/email-learners$/u,
    "The details are being emailed.",
  ],
  [
    "Deleting",
    "Delete this workshop?",
    "Keep it",
    "Delete workshop",
    "DELETE",
    /\/workshops\/admin\/[^/]+$/u,
    "Workshop deleted.",
  ],
] as const)
  test(`${what} a workshop cannot be waved away while it is being done`, async ({
    page,
  }) => {
    const { id } = await draft(
      page,
      `${what} ${Date.now().toString(36)}`,
      [48],
    );
    const opens = { Cancelling: yes, Emailing: "Email learners the details" };
    if (what in opens) await publish(page, id);
    await openWorkshop(page, id);
    if (what === "Publishing") await button(page, "Publish").click();
    else {
      await more(page).click();
      await page
        .getByRole("menuitem", {
          name: what === "Emailing" ? opens.Emailing : yes,
        })
        .click();
    }
    const asked = page.getByRole("dialog", { name: title });
    if (what === "Cancelling")
      await asked.getByRole("textbox").fill("The host is unwell");
    const letGo = await hold(page, method, path);
    await asked.getByRole("button", { name: yes, exact: true }).click();
    await staysWhileSent(page, title, no);
    letGo();
    await expect(page.getByText(done)).toBeVisible();
    await expect(asked).toBeHidden();
    // Only a deleted workshop takes its panel along.
    await expect(button(page, "Close panel")).toHaveCount(
      what === "Deleting" ? 0 : 1,
    );
  });

test("taking a guest out of a meeting, and saving its new name, cannot be waved away meanwhile", async ({
  page,
  academy,
}) => {
  const guest = await academy.createLearner("waved");
  const { workshop } = await meet(page, `wave${Date.now().toString(36)}`, {
    startsAt: at(48),
    inviteeUserIds: [guest.userId],
  });
  await page.goto(`/workshops?meeting=${workshop.id}&tab=people`);
  const letGo = await hold(page, "PATCH", /\/v1\/meetings\/[^/]+$/u);
  await button(page, `${guest.displayName}: more`).click({ timeout: 60_000 });
  await page.getByRole("menuitem", { name: "Remove from the meeting" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Remove" })
    .click();
  await staysWhileSent(page, `Remove ${guest.displayName}?`, "Keep");
  letGo();
  await expect(page.getByText(`${guest.displayName} removed.`)).toBeVisible();

  await button(page, "More for this meeting").click();
  await page.getByRole("menuitem", { name: "Change name or time" }).click();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("Its new name");
  const saves = await hold(page, "PATCH", /\/v1\/meetings\/[^/]+$/u);
  await button(page, "Save").click();
  await staysWhileSent(page, "Change meeting", "Cancel");
  saves();
  await expect(
    page.getByRole("heading", { name: "Its new name", level: 2 }),
  ).toBeVisible();
});

test("a list of people that is being imported cannot be waved away", async ({
  page,
}) => {
  const { id } = await draft(page, `list${Date.now().toString(36)}`, [48]);
  await publish(page, id);
  await page.goto(`/workshops/${id}/edit?kind=workshops&tab=people`);
  await button(page, "More for this list").click({ timeout: 60_000 });
  await page.getByRole("menuitem", { name: "Add from a file" }).click();
  const letGo = await hold(page, "POST", /\/registrants\/import$/u);
  await page
    .getByRole("dialog", { name: "Add from a file" })
    .locator("input[type=file]")
    .setInputFiles({
      name: "people.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("email\nimported.one@flow.test\n"),
    });
  await staysWhileSent(page, "Add from a file", "Cancel");
  letGo();
  await expect(page.getByText(/^1 added/u)).toBeVisible();
});

test("unpublishing asks before it stops a recording's upload, and a deleted workshop does not", async ({
  page,
  context,
}) => {
  const label = `film${Date.now().toString(36)}`;
  const { id } = await draft(page, label, [48]);
  await publish(page, id);
  await stubVideoUpload(context, crypto.randomUUID(), { held: true });
  await page.goto(`/workshops/${id}/edit?kind=workshops&tab=recordings`);
  await page
    .getByLabel(`Video of ${label}`)
    .setInputFiles(VIDEO_FILE, { timeout: 60_000 });
  const uploading = page.getByText(/^Uploading, /u);
  await expect(uploading).toBeVisible();

  const question = page.getByRole("dialog", { name: "Stop the upload?" });
  const unpublish = async () => {
    await more(page).click();
    await page.getByRole("menuitem", { name: "Unpublish" }).click();
  };
  await unpublish();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  await expect(uploading).toBeVisible();
  const status = async () =>
    (
      (await (
        await page.request.get(`${API}/workshops/admin/${id}`)
      ).json()) as { data: WorkshopAdmin }
    ).data.status;
  expect(await status()).toBe("published");
  await unpublish();
  await question.getByRole("button", { name: "Unpublish" }).click();
  await expect(page.getByText(/^Now a draft\./u)).toBeVisible();
  expect(await status()).toBe("draft");

  // A cancelled one still takes a recording; deleted, there is nothing to ask.
  await publish(page, id);
  await create(page, `/workshops/admin/${id}/cancel`, { reason: "No host" });
  await page.reload();
  await page
    .getByLabel(`Video of ${label}`)
    .setInputFiles(VIDEO_FILE, { timeout: 60_000 });
  await expect(uploading).toBeVisible();
  await more(page).click();
  await page.getByRole("menuitem", { name: "Delete workshop" }).click();
  await page
    .getByRole("dialog", { name: "Delete this workshop?" })
    .getByRole("button", { name: "Delete workshop" })
    .click();
  await expect(page.getByText("Workshop deleted.")).toBeVisible();
  await expect(button(page, "Close panel")).toHaveCount(0);
});

test("one passed over between two parts of the list comes by itself, and Show more is not left standing", async ({
  page,
}) => {
  const label = `gap${Date.now().toString(36)}`;
  for (const [name, hours] of [
    ["one", 30],
    ["two", 31],
    ["three", 32],
  ] as const)
    await meet(page, `${label} ${name}`, { startsAt: at(hours) });
  // The first ends before the second part is asked for: the third moves up
  // into the part that was already read.
  let ended = false;
  let gap = 0;
  await page.route(/\/workshops\/admin\/timeline\?/u, async (route) => {
    const url = new URL(route.request().url());
    const later = url.searchParams.get("offset") === "2";
    url.searchParams.set("offset", "0");
    const response = await route.fetch({ url: url.href });
    const body = (await response.json()) as { data: WorkshopTimelineResponse };
    const [one, two, three] = body.data.items;
    if (three) {
      if (later) ended = true;
      const now = ended ? [two!, three, one!] : [one!, two!, three];
      body.data.items = later ? now.slice(2) : now.slice(0, 2);
      body.data.nextOffset = later ? null : 2;
      if (later) gap += 1;
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto(`/workshops?q=${label}`);
  const rows = page.getByRole("listitem").filter({ hasText: label });
  await expect(rows).toHaveCount(2, { timeout: 60_000 });
  await button(page, /^Show more/u).click();
  await expect(rows).toHaveText([/two/u, /three/u, /one/u]);
  await expect(button(page, /^Show more/u)).toHaveCount(0);
  // Asked for again once, not over and over.
  await page.waitForTimeout(1_000);
  expect(gap).toBe(2);
});

test("a day that someone else changes while yours is being saved is not overwritten", async ({
  page,
}) => {
  const { id } = await draft(page, `race${Date.now().toString(36)}`, [48]);
  const address = `${API}/workshops/admin/${id}`;
  const day = async () =>
    (
      (await (await page.request.get(address)).json()) as {
        data: WorkshopAdmin;
      }
    ).data.sessions[0]!;
  const minutes = async () => {
    const { startsAt, endsAt } = await day();
    return (Date.parse(endsAt) - Date.parse(startsAt)) / 60_000;
  };
  await openWorkshop(page, id);
  await button(page, "Edit").click();
  await button(page, /^Length/u).click();
  await page.getByRole("menuitem", { name: "2 hours", exact: true }).click();
  // The colleague's save comes after the form has looked, before its own.
  let raced = false;
  await page.route(address, async (route) => {
    if (route.request().method() === "PATCH" && !raced) {
      raced = true;
      const { id: dayId, startsAt, endsAt, timeZone } = await day();
      const theirs = await page.request.patch(address, {
        data: {
          sessions: [
            {
              id: dayId,
              startsAt,
              endsAt,
              timeZone,
              delivery: "live",
              title: "Named meanwhile",
            },
          ],
        },
      });
      expect(theirs.ok(), await theirs.text()).toBe(true);
    }
    await route.fallback();
  });
  const save = page.getByRole("button", { name: /^Save/u });
  await save.click();
  await expect(
    page.getByText("Someone else changed the days meanwhile."),
  ).toBeVisible();
  expect(raced).toBe(true);
  expect(await minutes()).toBe(60);
  expect((await day()).title).toBe("Named meanwhile");
  // Their change is in the form now, so the next save keeps both.
  await save.click();
  await expect.poll(minutes).toBe(120);
  expect((await day()).title).toBe("Named meanwhile");
});

test("the open row pressed again closes its panel, and a press beside a small window leaves it open", async ({
  page,
}) => {
  const title = `twice${Date.now().toString(36)}`;
  const { workshop } = await meet(page, title, { startsAt: at(48) });
  await page.goto(`/workshops?q=${title}`);
  await button(page, title).click();
  await expect(button(page, "Close panel")).toBeVisible();
  await button(page, title).click();
  await expect(button(page, "Close panel")).toBeHidden();

  await button(page, title).click();
  await button(page, "More for this meeting").click();
  await page.getByRole("menuitem", { name: "Change name or time" }).click();
  const asked = page.getByRole("dialog", { name: "Change meeting" });
  const name = asked.getByLabel("Name", { exact: true });
  await name.fill(`${title} moved`);
  await page.getByRole("heading", { name: "Live", level: 1 }).click();
  // It would close within this time.
  await page.waitForTimeout(500);
  await expect(name).toHaveValue(`${title} moved`);
  // Nothing goes out without a day or a time.
  await asked.getByLabel("Starts", { exact: true }).fill("");
  await expect(
    asked.getByText("A name, a day and a time are needed."),
  ).toBeVisible();
  await expect(asked.getByRole("button", { name: /^Save/u })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(asked).toBeHidden();
  expect(
    (await timeline(page, `kind=meeting&search=${title}`)).items[0]!.id,
  ).toBe(workshop.id);
});

for (const width of [1440, 390])
  test(`at ${width}, a row, or New meeting, pressed right after closing opens again`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const title = `again${Date.now().toString(36)}`;
    await meet(page, title, { startsAt: at(48) });
    await draft(page, title, [48]);
    // Both in one go, before the page can draw the closed item.
    const pressBoth = (closeName: string, next: string) =>
      page.evaluate(
        ([first, second]) => {
          const named = (name: string) =>
            [...document.querySelectorAll<HTMLElement>("button")].filter(
              (one) =>
                (one.getAttribute("aria-label") ?? one.textContent?.trim()) ===
                name,
            );
          const [close] = named(first!).slice(-1);
          const [opener] = named(second!);
          if (!close || !opener) throw new Error(`${first} or ${second}?`);
          close.click();
          opener.click();
        },
        [closeName, next],
      );
    for (const [list, item] of [
      [`/workshops?q=${title}`, /[?&]meeting=/u],
      [`/workshops?kind=workshops&q=${title}`, /\/workshops\/[^?]+\/edit/u],
    ] as const) {
      await page.goto(list);
      await button(page, title).click({ timeout: 60_000 });
      await expect(button(page, "Close panel")).toBeVisible();
      await page.waitForTimeout(700);
      await pressBoth("Close panel", title);
      // It would slide away, or stay away, within this time.
      await page.waitForTimeout(1_000);
      await expect(button(page, "Close panel")).toBeVisible();
      await expect(
        page.getByRole("heading", { name: title, level: 2 }),
      ).toBeVisible();
      await expect(page).toHaveURL(item);
      await page.waitForTimeout(700);
      await button(page, "Close panel").click();
      await expect(button(page, "Close panel")).toBeHidden();
    }
    await page.goto("/workshops");
    await button(page, "New meeting").click({ timeout: 60_000 });
    const name = page.getByLabel("Name (optional)");
    await expect(name).toBeVisible();
    await page.waitForTimeout(700);
    await pressBoth("Cancel", "New meeting");
    await page.waitForTimeout(1_000);
    await expect(name).toBeVisible();
    await expect(page).toHaveURL(/[?&]meeting=new/u);
  });

for (const width of [1440, 390])
  test(`at ${width}, Escape after a press beside a small window closes only that window`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const title = `beside${Date.now().toString(36)}`;
    const { workshop } = await meet(page, title, { startsAt: at(48) });
    await page.goto(`/workshops?meeting=${workshop.id}`);
    await button(page, "More for this meeting").click({ timeout: 60_000 });
    await page.getByRole("menuitem", { name: "Cancel meeting" }).click();
    const asked = page.getByRole("dialog", { name: /^Cancel/u });
    await expect(asked).toBeVisible();
    await page.getByRole("heading", { name: title, level: 2 }).click();
    await expect(asked).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(asked).toBeHidden();
    // The panel would slide away within this time.
    await page.waitForTimeout(700);
    await expect(button(page, "Close panel")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(button(page, "Close panel")).toBeHidden();
  });

test("on a phone, a small window is there for a screen reader after Back and Forward too", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const title = `reader${Date.now().toString(36)}`;
  await draft(page, title, [48]);
  await page.goto(`/workshops?kind=workshops&q=${title}`);
  const list = page.getByRole("searchbox", { name: "Search workshops" });
  await button(page, title).click({ timeout: 60_000 });
  await expect(more(page)).toBeVisible();
  await page.goBack();
  await expect(more(page)).toBeHidden();
  await expect(list).toBeVisible();
  await page.goForward();
  await more(page).click();
  await page.getByRole("menuitem", { name: "Delete workshop" }).click();
  // By role: what is hidden from a screen reader is not found.
  const asked = page.getByRole("dialog", { name: "Delete this workshop?" });
  await expect(asked).toBeVisible();
  await expect(list).toHaveCount(0);
  await asked.getByRole("button", { name: "Keep it" }).click();
  await expect(asked).toHaveCount(0);
  await expect(more(page)).toBeVisible();
});

test("a meeting goes to a calendar from a second menu", async ({ page }) => {
  const title = `cal${Date.now().toString(36)}`;
  const { workshop } = await meet(page, title, { startsAt: at(48) });
  await page.goto(`/workshops?meeting=${workshop.id}`);
  await button(page, "More for this meeting").click({ timeout: 60_000 });
  await page.getByRole("menuitem", { name: "Add to calendar" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Google Calendar" }),
  ).toHaveAttribute("href", new RegExp(title, "u"));
  const file = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Outlook" }).click();
  expect((await file).suggestedFilename()).toBe(`${title}.ics`);
  await expect(button(page, "More for this meeting")).toBeFocused();
});

test("a workshop published without an email, and a quiet change, can be taken back", async ({
  page,
}) => {
  const title = `back${Date.now().toString(36)}`;
  const { id } = await draft(page, title, [48]);
  await openWorkshop(page, id);
  await button(page, "Publish").click();
  await page
    .getByRole("dialog", { name: "Publish this workshop?" })
    .getByRole("button", { name: "Publish" })
    .click();
  await expect(
    page.getByText("Published. Learners can see it now."),
  ).toBeVisible();
  await button(page, "Undo").click();
  await expect(button(page, "Publish")).toBeVisible();

  await button(page, "Edit").click();
  await titleField(page).fill(`${title} new`);
  await button(page, "Save").click();
  await expect(
    page.getByRole("heading", { name: `${title} new`, level: 2 }),
  ).toBeVisible();
  await button(page, "Undo").click();
  await expect(
    page.getByRole("heading", { name: title, level: 2, exact: true }),
  ).toBeVisible();
});

test("a saved workshop keeps its seats without a price, and a link with an empty box is left out", async ({
  page,
}) => {
  const title = `seats${Date.now().toString(36)}`;
  const made = await create<WorkshopAdmin>(page, "/workshops/admin", {
    title,
    capacity: 100,
    sessions: [],
  });
  await openWorkshop(page, made.id);
  await button(page, "Edit").click();
  await titleField(page).fill(`${title} new`);
  await button(page, /^More options/u).click();
  for (const [number, name, address] of [
    [1, "Slides", "https://example.com/slides"],
    [2, "No address", ""],
  ] as const) {
    await button(page, "Add a link").click();
    await page.getByLabel(`Name of link ${number}`).fill(name);
    await page.getByLabel(`Address of link ${number}`).fill(address);
  }
  await button(page, "Save").click();
  await expect(
    page.getByRole("heading", { name: `${title} new`, level: 2 }),
  ).toBeVisible();
  const answer = await page.request.get(`${API}/workshops/admin/${made.id}`);
  const saved = (await answer.json()).data as WorkshopAdmin;
  expect(saved.capacity).toBe(100);
  expect(saved.resources.map((link) => link.title)).toEqual(["Slides"]);
});

test("a saved link that is emptied stops the save, and its x still removes it", async ({
  page,
}) => {
  const made = await create<WorkshopAdmin>(page, "/workshops/admin", {
    title: `link${Date.now().toString(36)}`,
    resources: [
      { title: "Slides", url: "https://example.com/slides" },
      { title: "Code", url: "https://example.com/code" },
    ],
    sessions: [],
  });
  const links = async () => {
    const answer = await page.request.get(`${API}/workshops/admin/${made.id}`);
    const { resources } = (await answer.json()).data as WorkshopAdmin;
    return resources.map((link) => link.title);
  };
  await openWorkshop(page, made.id);
  await button(page, "Edit").click();
  await button(page, /^More options/u).click();
  const address = page.getByLabel("Address of link 1");
  await address.fill("");
  await button(page, "Save").click();
  await expect(
    page.getByText("A link needs a name and an address. Its x removes it."),
  ).toBeVisible();
  await expect(address).toBeVisible();
  expect(await links()).toEqual(["Slides", "Code"]);

  await button(page, "Remove link 1").click();
  await button(page, "Save").click();
  await expect.poll(links).toEqual(["Code"]);
});

test("Undo of a new price brings the old one back in its own currency", async ({
  page,
}) => {
  const made = await create<WorkshopAdmin>(page, "/workshops/admin", {
    title: `money${Date.now().toString(36)}`,
    priceMinor: 5000,
    currency: "USD",
    sessions: [],
  });
  const price = async () => {
    const answer = await page.request.get(`${API}/workshops/admin/${made.id}`);
    const now = (await answer.json()).data as WorkshopAdmin;
    return [now.priceMinor, now.currency];
  };
  expect(await price()).toEqual([5000, "USD"]);
  await openWorkshop(page, made.id);
  await button(page, "Edit").click();
  await button(page, /^More options/u).click();
  await page.getByLabel(/^Price/u).fill("999");
  await button(page, "Save").click();
  await expect.poll(price).toEqual([99900, "INR"]);
  await button(page, "Undo").click();
  await expect.poll(price).toEqual([5000, "USD"]);
});

test("the earliest day to pick is today where the workshop is, not where the browser is", async ({
  page,
}) => {
  const dayIn = (timeZone: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  // These two are 25 hours apart: at every moment one has another day than
  // the browser.
  const timeZone = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find(
    (zone) => dayIn(zone) !== dayIn("Asia/Kolkata"),
  )!;
  const { id } = await create<WorkshopAdmin>(page, "/workshops/admin", {
    title: `zone${Date.now().toString(36)}`,
    sessions: [
      { startsAt: at(48), endsAt: at(49), timeZone, delivery: "live" },
    ],
  });
  await openWorkshop(page, id);
  await button(page, "Edit").click();
  await button(page, /^Day/u).first().click();
  const [year, month, date] = dayIn(timeZone).split("-").map(Number);
  const name = (day: Date) =>
    `${day.getUTCDate()} ${day.toLocaleString("en", { month: "long", timeZone: "UTC" })} ${day.getUTCFullYear()}`;
  const today = new Date(Date.UTC(year!, month! - 1, date!));
  const before = new Date(today.getTime() - 24 * 60 * 60_000);
  const calendar = page.getByRole("dialog", { name: /^Day/u });
  const cell = (day: Date) =>
    calendar.getByRole("button", { name: name(day), exact: true });
  await expect(calendar).toBeVisible();
  // The calendar opens on the month of the session, two days on.
  while ((await cell(today).count()) === 0)
    await calendar.getByRole("button", { name: "Previous month" }).click();
  await expect(cell(today)).toBeEnabled();
  if ((await cell(before).count()) === 0)
    await calendar.getByRole("button", { name: "Previous month" }).click();
  await expect(cell(before)).toBeDisabled();
});

test("a published workshop's form stays whole while its day has no time", async ({
  page,
}) => {
  const { id } = await draft(page, `empty${Date.now().toString(36)}`, [48]);
  await publish(page, id);
  await openWorkshop(page, id);
  await button(page, "Edit").click();
  await page.getByLabel("Starts", { exact: true }).fill("");
  await expect(page.getByText(/becomes no time yet/u)).toBeVisible();
  await button(page, /^Save/u).click();
  await expect(page.getByText("Pick a day and time")).toBeVisible();
});

test("the buttons of a small window can be pressed: people on a laptop, a change on a phone", async ({
  page,
  academy,
}) => {
  const guest = await academy.createLearner("pressed");
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/workshops?meeting=new");
  await button(page, "Add people").click({ timeout: 60_000 });
  const people = page.getByRole("dialog", { name: "Add people" });
  await people
    .getByRole("searchbox", { name: "Find people by name or email" })
    .fill(guest.email);
  await people
    .getByRole("checkbox", { name: new RegExp(guest.email, "u") })
    .check();
  await people.getByRole("button", { name: "Add 1", exact: true }).click();
  await expect(people).toBeHidden();
  await expect(page.getByText(guest.displayName)).toBeVisible();

  const title = `fits${Date.now().toString(36)}`;
  const { workshop } = await meet(page, title, { startsAt: at(48) });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/workshops?meeting=${workshop.id}`);
  await button(page, "More for this meeting").click({ timeout: 60_000 });
  await page.getByRole("menuitem", { name: "Change name or time" }).click();
  const change = page.getByRole("dialog", { name: "Change meeting" });
  await change.getByRole("textbox", { name: /^Name/u }).fill(`${title} new`);
  await change.getByRole("button", { name: "Save", exact: true }).click();
  await expect(change).toBeHidden();
  await expect(
    page.getByRole("heading", { name: `${title} new`, level: 2 }),
  ).toBeVisible();
});

test("the list of people is downloaded from its menu", async ({ page }) => {
  const { id } = await draft(page, `file${Date.now().toString(36)}`, [48]);
  await page.goto(`/workshops/${id}/edit?kind=workshops&tab=people`);
  await button(page, "More for this list").click({ timeout: 60_000 });
  const file = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download the list" }).click();
  expect((await file).suggestedFilename()).toMatch(/-registrants\.csv$/u);
  await expect(button(page, "More for this list")).toBeVisible();
});

for (const width of [1440, 800, 390])
  test(`at ${width}, X, Escape and Cancel go back from a workshop's form, and ask first when something was typed`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const label = `back${Date.now().toString(36)}`;
    const { id } = await draft(page, label, [48]);
    await openWorkshop(page, id);
    const question = page.getByRole("dialog", {
      name: "Leave without saving?",
    });
    const ways = {
      // The bar above the page has a "Close" too.
      X: () => button(page, "Close").last().click(),
      Escape: () => page.keyboard.press("Escape"),
      Cancel: () => button(page, "Cancel").click(),
    };
    const isBack = async () => {
      await expect(titleField(page)).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: label, level: 2 }),
      ).toBeVisible();
      await expect(button(page, "Edit")).toBeFocused();
    };
    for (const leave of Object.values(ways)) {
      await button(page, "Edit").click();
      await expect(titleField(page)).toBeVisible();
      await leave();
      await isBack();

      await button(page, "Edit").click();
      await titleField(page).fill("Not saved");
      await leave();
      await question.getByRole("button", { name: "Cancel" }).click();
      await expect(question).toHaveCount(0);
      await expect(titleField(page)).toHaveValue("Not saved");
      await leave();
      await question.getByRole("button", { name: "Leave" }).click();
      await isBack();
    }

    // A menu of the form takes Escape first.
    await button(page, "Edit").click();
    await button(page, /^Length/u).click();
    const hours = page.getByRole("menuitem", { name: "2 hours", exact: true });
    await expect(hours).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(hours).toHaveCount(0);
    await expect(titleField(page)).toBeVisible();
    // Also while the keyboard is still on the button that opened it, as in the
    // moment before the menu takes over.
    await button(page, /^Length/u).click();
    await expect(hours).toBeVisible();
    await button(page, /^Length/u).dispatchEvent("keydown", {
      key: "Escape",
      cancelable: true,
    });
    await expect(hours).toHaveCount(0);
    await expect(titleField(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await isBack();
    // The next one closes the panel.
    await page.keyboard.press("Escape");
    await expect(button(page, "Edit")).toHaveCount(0);
  });
