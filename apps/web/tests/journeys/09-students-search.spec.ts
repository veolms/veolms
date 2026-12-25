/**
 * The Students page keeps its search in the address (`?q=`): opening a
 * student beside the list and closing them shows the same search and
 * results, and so does a reload.
 */
import { expect, test } from "./support/test";

test("the students search survives opening a student, Back and a reload", async ({
  page,
  academy,
}) => {
  const learner = await academy.createLearner("searchkeep");
  await academy.signInAsAdmin();

  await page.goto("/students");
  const search = page.locator("#students-search-input");
  await search.fill(learner.username);
  await expect(page).toHaveURL(
    new RegExp(`[?&]q=${learner.username}(&|$)`, "u"),
  );
  const row = page.getByText(learner.displayName, { exact: true }).first();
  await expect(row).toBeVisible();

  // The name opens the profile box; the rest of the row opens the student.
  const openRow = page.getByRole("row", {
    name: `View profile of ${learner.displayName}`,
  });
  await openRow.click({ position: { x: 8, y: 8 } });
  await expect(page).toHaveURL(
    new RegExp(`/students/${learner.username}\\?q=${learner.username}$`, "u"),
  );
  await page.getByRole("button", { name: /^Close/ }).click();

  await expect(page).toHaveURL(
    new RegExp(`/students\\?q=${learner.username}$`, "u"),
  );
  await expect(search).toHaveValue(learner.username);
  await expect(
    page.getByText(learner.displayName, { exact: true }).first(),
  ).toBeVisible();

  await page.reload();
  await expect(page.locator("#students-search-input")).toHaveValue(
    learner.username,
  );
});

test("a student opened from Add student closes back to the list", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const learner = await academy.createLearner("addthenopen");
  await academy.signInAsAdmin();
  await page.goto(`/students?q=${learner.username}&student=new`);
  const adding = page.getByRole("textbox", { name: "Email" });
  await expect(adding).toBeVisible({ timeout: 60_000 });

  await page
    .getByRole("row", { name: `View profile of ${learner.displayName}` })
    .click({ position: { x: 8, y: 8 } });
  await expect(page).toHaveURL(
    new RegExp(`/students/${learner.username}\\?`, "u"),
  );
  await expect(adding).toHaveCount(0);
  await page.getByRole("button", { name: "Close panel" }).click();
  await expect(page).toHaveURL(/\/students(\?|$)/u);
  await expect(adding).toHaveCount(0);
});
