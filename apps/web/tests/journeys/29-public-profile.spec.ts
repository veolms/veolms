/**
 * A visitor opens a member's public profile and finds the learning
 * showcase: today's goal, the current run, the week's stars and the
 * best-of figures.
 */
import { expect, test } from "./support/test";

test("a visitor sees a member's learning showcase", async ({
  page,
  academy,
}) => {
  const member = await academy.createLearner("profile_owner");

  await page.goto(`/${member.username}`);

  await expect(
    page.getByRole("heading", { name: "Public profile" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Learning Streaks" }),
  ).toBeVisible();
  await expect(page.getByText("Today", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Learning Streak", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", {
      name: /^\d+ of 7 goals completed this week$/u,
    }),
  ).toBeVisible();
  await expect(page.getByText("Longest Streak", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Total Study Day", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Total Learning", { exact: true })).toBeVisible();
});
