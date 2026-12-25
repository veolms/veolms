/**
 * The panel beside a staff list belongs to the item it shows: a slow save of
 * the item before it does not close it, its handle does not stay behind on
 * another settings tab, and a question before closing leaves it open.
 */
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

// Role names and link paths are unique: a server used again, or a repeated
// test, keeps the ones of the run before.
const unique = () => Date.now().toString(36);

test("a slow save of one role leaves the next role open", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
  const ids: string[] = [];
  const run = unique();
  const one = `Slow save one ${run}`;
  const two = `Slow save two ${run}`;
  for (const name of [one, two]) {
    const made = await page.request.post(`${API}/team/roles`, {
      data: { name, permissions: ["course.read"] },
    });
    expect(made.ok(), await made.text()).toBe(true);
    ids.push((await made.json()).data.id);
  }
  let saved = false;
  await page.route(/\/v1\/team\/roles\/[^/]+$/u, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    const response = await route.fetch();
    saved = response.ok();
    return route.fulfill({ response });
  });

  await page.goto(`/team/roles?role=${ids[0]}`);
  const panel = page.getByRole("complementary", { name: "Role details" });
  const name = panel.getByRole("textbox", { name: /name/iu }).first();
  await expect(name).toHaveValue(one, { timeout: 60_000 });
  await name.fill(`${one} renamed`);
  await panel.getByRole("button", { name: "Save role" }).click();
  await page.getByRole("navigation", { name: "Roles" }).getByText(two).click();
  const question = page.getByRole("dialog", { name: /Leave|Discard/u });
  await question.getByRole("button", { name: /Leave|Discard/u }).click();
  await expect(name).toHaveValue(two);
  expect(saved).toBe(false);

  await expect(page.getByText(`${one} renamed saved.`)).toBeVisible({
    timeout: 15_000,
  });
  await expect(name).toHaveValue(two);
});

test("a link's panel leaves no handle on another settings tab", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await academy.signInAsAdmin();
  const path = `handle-stays-${unique()}`;
  const made = await page.request.post(`${API}/links`, {
    data: { path, destination: "https://example.com/a" },
  });
  expect(made.ok(), await made.text()).toBe(true);

  await page.goto("/settings/links");
  await page
    .getByRole("button", { name: `Open details of ${path}` })
    .or(page.getByLabel(new RegExp(`^Open details of .*${path}`, "u")))
    .first()
    .click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Close panel" }).click();
  const handle = page.getByLabel("Resize link panel");
  await expect(handle).toBeVisible();
  await page.getByRole("tab", { name: "Profile", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/profile/u);
  await expect(handle).toHaveCount(0);
});

test("Back asks again after keeping a new course order", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const first = await academy.createCourse({ title: "Order one" });
  await academy.createCourse({ title: "Order two" });
  await academy.signInAsAdmin();
  await page.goto("/courses");
  await page
    .getByRole("button", { name: "Reorder courses" })
    .click({ timeout: 60_000 });
  const panel = page.getByRole("dialog", { name: "Reorder courses" });
  const move = panel.getByRole("button", {
    name: new RegExp(`^Move ${first.title} (up|down)$`, "u"),
    disabled: false,
  });
  await move.first().click();

  const question = page.getByRole("dialog", { name: "Discard the new order?" });
  for (const time of ["first", "second"]) {
    await test.step(`the ${time} Back asks`, async () => {
      await page.goBack();
      await question.getByRole("button", { name: "Cancel" }).click();
      await expect(question).toBeHidden();
      await expect(panel).toBeVisible();
      // The closed question's own Back step goes a moment later.
      await page.waitForTimeout(1_000);
    });
  }
});
