/**
 * Typed work is never lost without a word: a half-written internal note waits
 * with its own report and stays internal, also one the server refused, and
 * unsaved text of a legal page is asked about before another page takes its
 * place, stays when it was typed while a save ran, and never replaces what
 * another admin saved meanwhile without asking. A text nobody touched follows
 * the academy's name; a typed one stays.
 */
import type { BrowserContext, Page } from "@playwright/test";
import type {
  CreateSupportTicketResponse,
  LegalPagesResponse,
  PublicPlatformSettingsResponse,
} from "@veolms/contracts";
import { PORTS, WEB_URL } from "./support/ports";
import { expect, test, type Academy } from "./support/test";

const API_URL = `http://127.0.0.1:${PORTS.api}/v1`;
const NOTE = "Only the team should read this";

/** Two reports of one learner, with the first open for the team. */
async function openTwoReports(
  page: Page,
  context: BrowserContext,
  academy: Academy,
  learner: string,
) {
  await academy.signedInLearner(learner);
  const tickets: { id: string; content: string }[] = [];
  for (const content of ["The first lesson is silent", "My name is wrong"]) {
    const reported = await context.request.post(`${API_URL}/support/tickets`, {
      data: { kind: "problem", category: "bug", content },
    });
    expect(reported.status()).toBe(201);
    const { data } = (await reported.json()) as {
      data: CreateSupportTicketResponse;
    };
    tickets.push({ id: data.id, content });
  }
  const [first, second] = tickets as [
    (typeof tickets)[number],
    (typeof tickets)[number],
  ];

  await context.clearCookies();
  await academy.signInAsAdmin();
  await page.goto(`/support-inbox?ticket=${first.id}`);
  const panel = page.locator('[aria-label="Report details"]');
  const heading = (name: string) => panel.getByRole("heading", { name });
  const note = panel.getByRole("textbox", { name: "Team note" });
  const open = (content: string) =>
    page
      .getByRole("button", { name: new RegExp(content, "u") })
      .first()
      .click();

  await expect(heading(first.content)).toBeVisible();
  return { panel, heading, note, open, first, second };
}

test("a half-written note waits with its own report", async ({
  page,
  context,
  academy,
}) => {
  const { panel, heading, note, open, first, second } = await openTwoReports(
    page,
    context,
    academy,
    "two_reports",
  );
  await panel.getByRole("tab", { name: "Team note" }).click();
  await note.click();
  await page.keyboard.type(NOTE);
  await expect(note).toContainText(NOTE);

  // The other report starts empty, as a reply to its student.
  await open(second.content);
  await expect(heading(second.content)).toBeVisible();
  await expect(
    panel.getByRole("textbox", { name: "Your reply" }),
  ).not.toContainText(NOTE);

  // Back on the first one, the words are there, and still internal.
  await open(first.content);
  await expect(heading(first.content)).toBeVisible();
  await expect(note).toContainText(NOTE);

  // Once sent it is not offered again.
  await panel.getByRole("button", { name: "Add note" }).click();
  await expect(panel.locator("li[id^=support-note-]").first()).toContainText(
    NOTE,
  );
  await open(second.content);
  await expect(heading(second.content)).toBeVisible();
  await open(first.content);
  await expect(heading(first.content)).toBeVisible();
  await expect(note).not.toContainText(NOTE);
});

test("a note refused after its report was opened again comes back as a note", async ({
  page,
  context,
  academy,
}) => {
  const { panel, heading, note, open, first, second } = await openTwoReports(
    page,
    context,
    academy,
    "refused_note",
  );
  let refuse: (() => void) | undefined;
  await page.route(
    /\/support\/tickets\/[^/]+\/messages(?:\?|$)/u,
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await new Promise<void>((answer) => (refuse = answer));
      return route.abort();
    },
  );
  await panel.getByRole("tab", { name: "Team note" }).click();
  await note.click();
  await page.keyboard.type(NOTE);
  await panel.getByRole("button", { name: "Add note" }).click();
  await expect.poll(() => Boolean(refuse)).toBe(true);
  await open(second.content);
  await expect(heading(second.content)).toBeVisible();
  await open(first.content);
  await expect(heading(first.content)).toBeVisible();

  // The box stands ready for an answer to the student when the note returns.
  await panel.getByRole("tab", { name: "Reply" }).click();
  await expect(
    panel.getByRole("textbox", { name: "Your reply" }),
  ).not.toContainText(NOTE);
  refuse!();
  await expect(note).toContainText(NOTE);
  await expect(panel.getByRole("button", { name: "Add note" })).toBeEnabled();
});

/** Messages wait at the server's door until `refuse` turns the next away. */
async function holdMessages(page: Page) {
  const waiting: (() => void)[] = [];
  await page.route(
    /\/support\/tickets\/[^/]+\/messages(?:\?|$)/u,
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await new Promise<void>((answer) => waiting.push(answer));
      return route.abort();
    },
  );
  return {
    sent: () => expect.poll(() => waiting.length).toBeGreaterThan(0),
    refuse: async () => {
      const failed = page.waitForEvent("requestfailed", (request) =>
        /\/messages(?:\?|$)/u.test(request.url()),
      );
      waiting.shift()!();
      await failed;
    },
  };
}

test("refused words come back as what they were sent as, whatever was chosen meanwhile", async ({
  page,
  context,
  academy,
}) => {
  const { panel, heading, note, open, first, second } = await openTwoReports(
    page,
    context,
    academy,
    "refused_modes",
  );
  const { sent, refuse } = await holdMessages(page);
  const reply = panel.getByRole("textbox", { name: "Your reply" });
  const tab = (name: string) => panel.getByRole("tab", { name });
  const away = async () => {
    await open(second.content);
    await expect(heading(second.content)).toBeVisible();
  };
  const back = async () => {
    await open(first.content);
    await expect(heading(first.content)).toBeVisible();
  };

  // A note, left with the other kind chosen: never a reply to the student.
  await tab("Team note").click();
  await note.click();
  await page.keyboard.type(NOTE);
  await panel.getByRole("button", { name: "Add note" }).click();
  await sent();
  await tab("Reply").click();
  await away();
  await refuse();
  await back();
  await expect(note).toContainText(NOTE);

  // The same with the report still open.
  await panel.getByRole("button", { name: "Add note" }).click();
  await sent();
  await tab("Reply").click();
  await expect(reply).toContainText(NOTE);
  await refuse();
  await expect(note).toContainText(NOTE);

  // Words half written while it is on its way keep their own kind.
  await panel.getByRole("button", { name: "Add note" }).click();
  await sent();
  await away();
  await back();
  await tab("Reply").click();
  await reply.click();
  await page.keyboard.type("Dear learner");
  await away();
  await refuse();
  await back();
  await expect(reply).toContainText("Dear learner");
  await expect(reply).not.toContainText(NOTE);

  // And a reply, left with the note chosen, is still a reply.
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await sent();
  await tab("Team note").click();
  await away();
  await refuse();
  await back();
  // The note refused before it waited longer: it is shown first.
  await expect(note).toContainText(NOTE);
  await expect(note).not.toContainText("Dear learner");
  await page.unroute(/\/support\/tickets\/[^/]+\/messages(?:\?|$)/u);
  await panel.getByRole("button", { name: "Add note" }).click();
  await expect(reply).toContainText("Dear learner");
});

test("unsaved text of a legal page is asked about first", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform/legal");
  const heading = page.getByRole("textbox", { name: /^Heading/u });
  await heading.fill("A heading nobody saved");

  const pick = async () => {
    const box = page.getByRole("button", { name: /^Page to edit/u });
    // The list closes when the page scrolls. The robot scrolls and clicks
    // within one frame, which a person can't: the scroll ends first.
    await box.scrollIntoViewIfNeeded();
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    await box.click();
    await page.getByRole("option", { name: /Privacy/u }).click();
  };
  const question = page.getByRole("dialog", {
    name: "Leave without saving?",
  });
  await pick();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(heading).toHaveValue("A heading nobody saved");

  await pick();
  await question.getByRole("button", { name: "Leave" }).click();
  await expect(heading).not.toHaveValue("A heading nobody saved");
});

test("a legal page's default text follows the academy's name until it is typed on", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  // The name arrives late, as after a rename the built pages do not know yet.
  const newName = "Long name ".repeat(12).trim();
  let release = () => {};
  let held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/platform\/public-settings(?:\?|$)/u, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      data: PublicPlatformSettingsResponse;
    };
    body.data.academy = {
      logoUrl: null,
      supportEmail: null,
      companyName: null,
      legacyBrand: false,
      ...body.data.academy,
      name: newName,
    };
    await held;
    await route.fulfill({ response, json: body });
  });
  const title = page.getByRole("textbox", { name: "Page title" });
  const description = page.getByRole("textbox", { name: "Meta description" });
  const heading = page.getByRole("textbox", { name: /^Heading/u });

  await page.goto("/platform/legal");
  await expect(title).toHaveValue(/ \| /u, { timeout: 60_000 });
  release();
  await expect(description).toHaveValue(new RegExp(newName, "u"));
  // Too long for a title the page could be saved with: left out.
  await expect(title).toHaveValue(
    "Refund, Cancellation, Delivery & Contact Policies",
  );

  held = new Promise<void>((resolve) => (release = resolve));
  await page.reload();
  await heading.fill("Typed before the name came");
  const before = await description.inputValue();
  const arrived = page.waitForResponse(/\/platform\/public-settings(?:\?|$)/u);
  release();
  await arrived;
  await expect(page.getByText(newName).first()).toBeAttached();
  await expect(heading).toHaveValue("Typed before the name came");
  await expect(description).toHaveValue(before);
});

test("a legal page opened by a link shows its own text, and says so when it cannot be loaded", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const slugs = ["terms", "privacy"];
  const address = (slug: string) => `${API_URL}/platform/legal-pages/${slug}`;
  for (const slug of slugs) {
    const saved = await page.request.put(address(slug), {
      headers: { origin: WEB_URL },
      data: {
        title: `Our ${slug}`,
        description: "Ours",
        heading: `Our ${slug}`,
        effective: "",
        markdown: `The saved ${slug}`,
      },
    });
    expect(saved.ok(), await saved.text()).toBe(true);
  }
  const open = (name: string) =>
    page.getByRole("link", { name }).first().click();

  await page.goto("/terms");
  await expect(page.getByText("The saved terms")).toBeVisible();
  await open("Privacy Policy");
  await expect(page.getByText("The saved privacy")).toBeVisible();
  await expect(page).toHaveTitle("Our privacy");
  await open("About Us");
  await expect(
    page.getByText(/is an online education platform/u),
  ).toBeVisible();

  await page.route(/\/legal-pages\/contact$/u, (route) => route.abort());
  await open("Contact Us");
  await expect(page.getByText(/could not be loaded/u)).toBeVisible();
  // The rest of the site still works.
  await open("Terms of Service");
  await expect(page.getByText("The saved terms")).toBeVisible();

  for (const slug of slugs)
    await page.request.delete(address(slug), { headers: { origin: WEB_URL } });
});

test("legal pages without a saved text show a default one with the academy's name as it is", async ({
  page,
}) => {
  const name = "A*B [x](y) <b> www.a.com";
  await page.route(/\/platform\/public-settings(?:\?|$)/u, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      data: PublicPlatformSettingsResponse;
    };
    body.data.academy = {
      name,
      logoUrl: null,
      supportEmail: null,
      companyName: null,
      legacyBrand: false,
    };
    await route.fulfill({ response, json: body });
  });
  const main = page.getByRole("main");
  await page.goto("/about");
  for (const { link, section } of [
    { link: "Terms of Service", section: "Acceptable use" },
    { link: "Privacy Policy", section: "Information we collect" },
    { link: "Refund & Cancellation Policy", section: "Refund Policy" },
    { link: "Community Guidelines", section: "Be respectful" },
    { link: "Contact Us", section: "Write to us" },
    { link: "Delete Your Account", section: "How to request deletion" },
    { link: "About Us", section: `What ${name} offers` },
  ]) {
    await page.getByRole("link", { name: link }).first().click();
    await expect(
      main.getByRole("heading", { level: 2, name: section }),
    ).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(async () => (await main.innerText()).replaceAll("\u2060", ""))
      .toContain(name);
    await expect(main.locator('a[href="y"], a[href*="a.com"], b')).toHaveCount(
      0,
    );
    // The About page names no way to write.
    if (link !== "About Us")
      await expect(
        main.getByRole("link", { name: "Help and feedback" }).first(),
      ).toHaveAttribute("href", "/support");
  }
  // "On this page" leads to the section.
  await page.getByRole("link", { name: `What ${name} offers` }).click();
  await expect(page).toHaveURL(/\/about#what-we-offer$/u);
});

test("legal page text typed while a save runs is kept, and a reset replaces it", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform/legal");
  const title = page.getByRole("textbox", { name: "Page title" });
  const heading = page.getByRole("textbox", { name: /^Heading/u });
  const save = page.getByRole("button", { name: "Save and publish" });
  await expect(title).toBeVisible({ timeout: 60_000 });
  const builtIn = {
    title: await title.inputValue(),
    heading: await heading.inputValue(),
  };

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/platform\/legal-pages\/policies$/u, async (route) => {
    if (route.request().method() === "PUT") await held;
    await route.continue();
  });
  await title.fill("Saved title");
  await save.click();
  await heading.fill("Typed meanwhile");
  // The save under way has not been forgotten: no second one beside it.
  await expect(save).toBeDisabled();
  release();
  await expect(page.getByText(/Showing the text saved here/u)).toBeVisible();
  await expect(title).toHaveValue("Saved title");
  await expect(heading).toHaveValue("Typed meanwhile");
  await save.click();
  await expect(save).toBeDisabled();
  await expect(page.getByRole("button", { name: "Discard" })).toHaveCount(0);

  await title.fill("Not saved");
  await page.getByRole("button", { name: "Use the default text" }).click();
  await page
    .getByRole("button", { name: "Confirm: use the default text" })
    .click();
  await expect(page.getByText(/shows a general default text/u)).toBeVisible();
  await expect(title).toHaveValue(builtIn.title);
  await expect(heading).toHaveValue(builtIn.heading);
});

test("a legal page another admin saved meanwhile is asked about before it is replaced", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform/legal");
  const title = page.getByRole("textbox", { name: "Page title" });
  const save = page.getByRole("button", { name: "Save and publish" });
  await expect(title).toBeVisible({ timeout: 60_000 });
  await title.fill("My title");

  const pages = `${API_URL}/platform/legal-pages`;
  const theirs = await page.request.put(`${pages}/policies`, {
    headers: { origin: WEB_URL },
    data: {
      title: "Their title",
      description: "Their description",
      heading: "Their heading",
      effective: "",
      markdown: "Their text",
    },
  });
  expect(theirs.ok(), await theirs.text()).toBe(true);
  const savedTitle = async () => {
    const { data } = (await (await page.request.get(pages)).json()) as {
      data: LegalPagesResponse;
    };
    return data.pages.find(({ slug }) => slug === "policies")?.title;
  };

  const question = page
    .getByRole("dialog")
    .filter({ hasText: "Someone else changed this page since you opened it." });
  await save.click();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  await expect(title).toHaveValue("My title");
  expect(await savedTitle()).toBe("Their title");

  await save.click();
  await question.getByRole("button", { name: "Save mine" }).click();
  await expect(page.getByText(/Showing the text saved here/u)).toBeVisible();
  expect(await savedTitle()).toBe("My title");

  // The next one follows this form's own save: nothing to ask.
  await title.fill("My second title");
  await save.click();
  await expect.poll(savedTitle).toBe("My second title");
  await expect(question).toHaveCount(0);

  await page.getByRole("button", { name: "Use the default text" }).click();
  await page
    .getByRole("button", { name: "Confirm: use the default text" })
    .click();
  await expect(page.getByText(/shows a general default text/u)).toBeVisible();
});

test("Discard after another admin's save starts from their text, and waits while a save looks it up", async ({
  page,
  context,
  academy,
}) => {
  await page.clock.install();
  await academy.signInAsAdmin();
  await page.goto("/platform/legal");
  const title = page.getByRole("textbox", { name: "Page title" });
  const save = page.getByRole("button", { name: "Save and publish" });
  const discard = page.getByRole("button", { name: "Discard" });
  await expect(title).toBeVisible({ timeout: 60_000 });
  await title.fill("My title");
  const theirs = await page.request.put(
    `${API_URL}/platform/legal-pages/policies`,
    {
      headers: { origin: WEB_URL },
      data: {
        title: "Their title",
        description: "Their description",
        heading: "Their heading",
        effective: "",
        markdown: "Their text",
      },
    },
  );
  expect(theirs.ok(), await theirs.text()).toBe(true);

  // The connection comes back a while later: the page reads their version.
  await page.clock.fastForward(61_000);
  const read = page.waitForResponse(/\/platform\/legal-pages$/u);
  await context.setOffline(true);
  await context.setOffline(false);
  await read;
  await expect(title).toHaveValue("My title");
  await discard.click();
  await expect(title).toHaveValue("Their title");

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/platform\/legal-pages$/u, async (route) => {
    await held;
    await route.continue();
  });
  await title.fill("Built on theirs");
  await save.click();
  await expect(discard).toBeDisabled();
  release();
  // Nothing of theirs is replaced: nothing to ask.
  await expect(
    page.getByText(/saved\. The public page shows it/u),
  ).toBeVisible();
  await expect(page.getByText("Replace their version?")).toHaveCount(0);
  await expect(title).toHaveValue("Built on theirs");

  await page.getByRole("button", { name: "Use the default text" }).click();
  await page
    .getByRole("button", { name: "Confirm: use the default text" })
    .click();
  await expect(page.getByText(/shows a general default text/u)).toBeVisible();
});
