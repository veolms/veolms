/**
 * Choosing a list of people for a workshop only shows what would happen.
 * Nobody is added, and nobody emailed, until "Add N people" is pressed.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

test("a list of people is checked before anyone is added", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const live = await academy.createLiveClass("importcheck");
  const known = await academy.createLearner("importknown");
  const fresh = `import.${Date.now()}@journey.test`;
  const csv = [
    "email,name",
    `${fresh},Asha Rao`,
    "",
    `${known.email},`,
    `${live.learner.email},`,
    "priya.sharma@,",
    `${fresh},`,
  ].join("\r\n");
  await academy.signInAsAdmin();
  await page.goto(`/workshops/${live.workshopId}/edit`);
  await page.getByRole("tab", { name: "People", exact: true }).click();
  await expect(page.getByText("1 person", { exact: true })).toBeVisible();

  await chooseFile(page, csv);
  const check = page.getByRole("group", {
    name: "Add 2 people from batch-12.csv?",
  });
  await expect(check).toBeVisible();
  await expect(check).toContainText("Nothing has happened yet.");
  await expect(check).toContainText("new here: gets an account and an email");
  await expect(check).toContainText("has an account: gets an email");
  await expect(check).toContainText(
    "is already in this workshop: nothing changes",
  );
  // Rows are counted as the file has them: its header and empty line too.
  await expect(check).toContainText("Row 6: priya.sharma@ is not a full email");
  await expect(check).toContainText("Row 7: same email as row 2");
  await check.getByRole("button", { name: "Show all 5 rows" }).click();
  await expect(check.getByText("Already in", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(check).toBeHidden();
  await page.reload();
  await page.getByRole("tab", { name: "People", exact: true }).click();
  await expect(page.getByText("1 person", { exact: true })).toBeVisible();

  await chooseFile(page, csv);
  await page.getByRole("button", { name: "Add 2 people" }).click();
  await expect(page.getByText(/^2 added \(1 new accounts\)/u)).toBeVisible();
  await expect(page.getByText("3 people", { exact: true })).toBeVisible();
  await expect(page.getByText(fresh, { exact: true })).toBeVisible();
  await expect(page.getByText(known.email, { exact: true })).toBeVisible();

  // The same file again: everyone is in, so there is nothing to add.
  await chooseFile(page, csv);
  await expect(
    page.getByRole("group", { name: "Nobody to add from batch-12.csv" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Add \d/u })).toBeHidden();
});

async function chooseFile(page: Page, csv: string) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import CSV" }).click();
  await (
    await chooser
  ).setFiles({
    name: "batch-12.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
}
