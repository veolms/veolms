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

test("a second press on the open student closes it", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const learner = await academy.createLearner("presstwice");
  await academy.signInAsAdmin();
  await page.goto(`/students?q=${learner.username}`);
  const row = page.getByRole("row", {
    name: `View profile of ${learner.displayName}`,
  });
  const close = page.getByRole("button", { name: "Close panel" });
  await row.click({ position: { x: 8, y: 8 }, timeout: 60_000 });
  await expect(close).toBeVisible();
  await row.click({ position: { x: 8, y: 8 } });
  await expect(close).toHaveCount(0);
});

test("a student just added is open in the panel at once", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/v1\/students$/u, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await page.goto("/students?student=new");
  const name = `Added ${Date.now().toString(36)}`;
  await page
    .getByRole("textbox", { name: "Name" })
    .fill(name, { timeout: 60_000 });
  await page
    .getByRole("textbox", { name: "Email" })
    .fill(`added-${Date.now()}@journey.test`);
  await page.getByRole("button", { name: "Add student" }).last().click();
  // A search made while it is being added stays.
  const search = page.getByRole("textbox", { name: "Search students" });
  await search.fill("journey");
  await expect(page).toHaveURL(/q=journey/u);
  answer();
  await expect(page).toHaveURL(/\/students\/[^?/]+\?.*q=journey/u);
  await expect(
    page.getByRole("complementary", { name: "Student details" }),
  ).toContainText(name);
  // The next one starts empty.
  await page.getByRole("button", { name: "Add student" }).first().click();
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue("");
});

test("the next student's text stays when the one before is added late", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/v1\/students$/u, async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  await page.goto("/students?student=new");
  const name = page.getByRole("textbox", { name: "Name" });
  const close = page.getByRole("button", { name: "Close panel" });
  const add = page.getByRole("button", { name: "Add student" });
  const first = `First ${Date.now().toString(36)}`;
  await name.fill(first, { timeout: 60_000 });
  await page
    .getByRole("textbox", { name: "Email" })
    .fill(`first-${Date.now()}@journey.test`);
  await add.last().click();
  await close.click();
  await add.first().click();
  await name.fill("The next one");
  await close.click();
  await expect(name).toHaveCount(0);

  answer();
  await expect(page.getByText(first).first()).toBeVisible();
  await add.first().click();
  await expect(name).toHaveValue("The next one");
});
