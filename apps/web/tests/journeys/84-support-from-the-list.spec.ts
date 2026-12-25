/**
 * Support and Feedback worked through from the list: a value is changed in
 * the row without opening the report, a report that leaves the list comes
 * back with Undo, and feedback has a page of its own.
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
