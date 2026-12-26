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

test("in Marketing a link opens beside the list, and typing left unsaved is asked about and kept", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
  const run = unique();
  const one = `Beside one ${run}`;
  const two = `Beside two ${run}`;
  for (const [name, path] of [
    [one, `beside-one-${run}`],
    [two, `beside-two-${run}`],
  ]) {
    const made = await page.request.post(`${API}/links`, {
      data: { name, path, destination: "https://example.com/a" },
    });
    expect(made.ok(), await made.text()).toBe(true);
  }

  await page.goto("/marketing/links");
  const row = (name: string) =>
    page.getByRole("row", { name: `Open details of ${name}` });
  await row(one).click({ timeout: 60_000 });
  const panel = page.getByRole("complementary", { name: "Link details" });
  await expect(panel).toContainText(one);
  await expect(page).toHaveURL(/\/marketing\/links\?link=/u);

  await panel.getByRole("button", { name: "Edit" }).click();
  const name = panel.getByRole("textbox", { name: /^Name/u });
  await name.fill(`${one} renamed`);
  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  await row(two).click();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(name).toHaveValue(`${one} renamed`);
  // The closed question's own Back step goes a moment later.
  await page.waitForTimeout(1_000);
  await row(two).click();
  await question.getByRole("button", { name: "Leave" }).click();
  await expect(panel).toContainText(two);

  await row(one).click();
  await panel.getByRole("button", { name: "Edit" }).click();
  await expect(panel).toContainText("Your unsaved changes are back.");
  await expect(name).toHaveValue(`${one} renamed`);
  await panel.getByRole("button", { name: "Save changes" }).click();
  await expect(row(`${one} renamed`)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Edit" })).toBeVisible();
});

test("a new link's details open in its place, and deleting it closes them", async ({
  page,
  academy,
}) => {
  // Here the panel lies over the list and has a Back entry of its own.
  await page.setViewportSize({ width: 1100, height: 900 });
  await academy.signInAsAdmin();
  await page.goto("/marketing/links?link=new");
  const panel = page.getByRole("dialog", { name: "Link details" });
  const form = panel.getByRole("form", { name: "New link" });
  const linkName = `Made here ${unique()}`;
  await form
    .getByRole("textbox", { name: "Page to open" })
    .fill("https://example.com/b", { timeout: 60_000 });
  await form.getByRole("textbox", { name: /^Name/u }).fill(linkName);
  await form.getByRole("button", { name: "Create link" }).click();
  await expect(panel.getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(panel).toContainText(linkName);

  await panel.getByRole("button", { name: "Delete" }).click();
  // Held down, as the button asks.
  await page
    .getByRole("button", { name: "Hold to Delete link" })
    .click({ delay: 2_500 });
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(/\/marketing\/links$/u);
  await expect(page.getByText(linkName)).toHaveCount(0);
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
