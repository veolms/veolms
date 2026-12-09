/**
 * A visitor opens a member's public profile and finds the learning
 * showcase: today's goal, the current run, the week's stars and the
 * best-of figures. The showcase is public, whether or not the member has
 * turned community progress sharing on.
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
  const weekStars = page.getByRole("img", {
    name: /^\d+ of 7 goals completed this week$/u,
  });
  await expect(weekStars).toBeVisible();
  for (const day of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) {
    await expect(weekStars.getByText(day, { exact: true })).toBeVisible();
  }
  await expect(page.getByText("Longest Streak", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Best Study Hour", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Total Learning", { exact: true })).toBeVisible();

  await expect(
    page.getByRole("heading", { name: "Contribution graph" }),
  ).toBeVisible();
  const graph = page.getByRole("group", {
    name: "Learning activity by day",
  });
  const todaySquare = graph.getByRole("img", { name: /, today$/u });
  await todaySquare.hover();

  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText("No study on");
  await expect(tooltip).toContainText("Today isn't over yet.");
});
