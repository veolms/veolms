/**
 * Typed work is never lost without a word: a half-written internal note waits
 * with its own report and stays internal, also one the server refused, and
 * unsaved text of a legal page is asked about before another page takes its
 * place, stays when it was typed while a save ran, and never replaces what
 * another admin saved meanwhile without asking.
 */
import type { BrowserContext, Page } from "@playwright/test";
import type {
  CreateSupportTicketResponse,
  LegalPagesResponse,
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
  await expect(
    panel.getByRole("textbox", { name: "Your reply" }),
  ).not.toContainText(NOTE);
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
  await expect(panel.getByRole("alert")).toContainText("note is not sent yet");
  await panel.getByRole("tab", { name: "Team note" }).click();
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
  await expect(reply).not.toContainText(NOTE);
  await refuse();
  await expect(panel.getByRole("alert")).toContainText("note is not sent yet");
  await tab("Team note").click();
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
  await expect(reply).toContainText("Dear learner");
  await expect(reply).not.toContainText(NOTE);
  await tab("Team note").click();
  await expect(note).toContainText(NOTE);
  await expect(note).not.toContainText("Dear learner");
  await page.unroute(/\/support\/tickets\/[^/]+\/messages(?:\?|$)/u);
  await panel.getByRole("button", { name: "Add note" }).click();
  await expect(note).not.toContainText(NOTE);
  await tab("Reply").click();
  await expect(reply).toContainText("Dear learner");
});

test("a list opened as the page comes to rest stays open, and closes when the page scrolls on", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform/legal");
  const box = page.getByRole("button", { name: /^Page to edit/u });
  // Not while the page still moves it by itself.
  let last = "";
  await expect
    .poll(
      async () => {
        const before = last;
        last = JSON.stringify(await box.boundingBox());
        return last === before;
      },
      { intervals: [300] },
    )
    .toBe(true);
  // The page's last scroll is told only after the press.
  const scrolled = await box.evaluate((button: HTMLElement) => {
    const main = document.querySelector("main")!;
    const before = main.scrollTop;
    main.scrollTop = before > 0 ? before - 1 : 1;
    button.click();
    return main.scrollTop !== before;
  });
  expect(scrolled).toBe(true);
  const option = page.getByRole("option", { name: /Privacy/u });
  await expect(option).toBeVisible();
  // Long enough for that scroll to have been told.
  await page.waitForTimeout(500);
  await expect(option).toBeVisible();

  await page.evaluate(() => {
    const main = document.querySelector("main")!;
    main.scrollTop += main.scrollTop >= 40 ? -40 : 40;
  });
  await expect(option).toHaveCount(0);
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
  await page.getByRole("button", { name: "Use the built-in text" }).click();
  await page
    .getByRole("button", { name: "Confirm: use the built-in text" })
    .click();
  await expect(page.getByText(/Showing the built-in text/u)).toBeVisible();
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

  await page.getByRole("button", { name: "Use the built-in text" }).click();
  await page
    .getByRole("button", { name: "Confirm: use the built-in text" })
    .click();
  await expect(page.getByText(/Showing the built-in text/u)).toBeVisible();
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

  await page.getByRole("button", { name: "Use the built-in text" }).click();
  await page
    .getByRole("button", { name: "Confirm: use the built-in text" })
    .click();
  await expect(page.getByText(/Showing the built-in text/u)).toBeVisible();
});
