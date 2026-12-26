/**
 * Support and Feedback worked through from the list: a value is changed in
 * the row without opening the report, a report that leaves the list comes
 * back with Undo, and feedback has a page of its own. An answer and a team
 * note go with Enter, each with a sound file.
 */
import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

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
