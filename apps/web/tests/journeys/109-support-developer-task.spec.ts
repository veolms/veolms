/**
 * A team member makes a task for developers from a ticket. The two link to
 * each other, and the ticket shows how far the task is.
 */
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

test("a ticket gets a developer task, and the two lead to each other", async ({
  page,
  context,
  academy,
}) => {
  await academy.signedInLearner("needs_a_developer");
  const reported = await context.request.post(`${API}/support/tickets`, {
    data: {
      kind: "problem",
      category: "bug",
      content: "The notes button does nothing",
    },
  });
  expect(reported.status()).toBe(201);
  const { data: ticket } = (await reported.json()) as { data: { id: string } };
  await context.clearCookies();
  await academy.signInAsAdmin();

  await page.goto(`/support-inbox?ticket=${ticket.id}`);
  const details = page.locator('[aria-label="Report details"]');
  await details
    .getByRole("button", { name: "Make developer task" })
    .click({ timeout: 60_000 });
  const task = details.getByRole("link", { name: /^Developer task/u });
  await expect(task).toBeVisible();
  await expect(
    details.getByRole("button", { name: "Make developer task" }),
  ).toHaveCount(0);

  await task.click();
  const back = page.getByRole("link", { name: /^Support ticket #\d+$/u });
  await expect(back).toBeVisible();
  await page.getByRole("button", { name: "Mark done", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Open again", exact: true }),
  ).toBeEnabled();

  await back.click();
  await expect(
    details.getByRole("link", { name: /^Developer task\s*Done$/u }),
  ).toBeVisible();
});
