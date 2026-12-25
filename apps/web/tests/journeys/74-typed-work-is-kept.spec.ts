/**
 * Typed work is never lost without a word: a half-written internal note waits
 * with its own report and stays internal, and unsaved text of a legal page is
 * asked about before another page takes its place.
 */
import type { CreateSupportTicketResponse } from "@veolms/contracts";
import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const API_URL = `http://127.0.0.1:${PORTS.api}/v1`;
const NOTE = "Only the team should read this";

test("a half-written note waits with its own report", async ({
  page,
  context,
  academy,
}) => {
  await academy.signedInLearner("two_reports");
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
  const note = panel.getByRole("textbox", { name: "Internal note" });
  const open = (content: string) =>
    page
      .getByRole("button", { name: new RegExp(content, "u") })
      .first()
      .click();

  await expect(heading(first.content)).toBeVisible();
  await panel.getByRole("tab", { name: "Internal note" }).click();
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
