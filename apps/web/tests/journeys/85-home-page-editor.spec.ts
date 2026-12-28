/**
 * Platform → Home page: what an admin types is kept while a save runs and
 * when the saved page cannot be read, and Discard shows the page as another
 * admin saved it.
 */
import type { HomePageSettingsResponse } from "@veolms/contracts";
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";
import { stubVideoUpload, VIDEO_FILE } from "./support/videoUploadStub";

const SETTINGS = /\/v1\/home\/page-settings$/u;
const eyebrow = (page: Page) =>
  page.getByRole("textbox", { name: "Line above the headline" });
const headline = (page: Page) =>
  page.getByRole("textbox", { name: /^Headline/u });
const save = (page: Page) => page.getByRole("button", { name: "Save changes" });

async function savedPage(page: Page): Promise<HomePageSettingsResponse> {
  const response = await page.request.get(`${API}/home/page-settings`);
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).data;
}

/** Another admin saves this line above the headline. */
async function savedElsewhere(page: Page, line: string) {
  const { settings, updatedAt } = await savedPage(page);
  const response = await page.request.put(`${API}/home/page-settings`, {
    headers: { origin: WEB_URL },
    data: {
      ...settings,
      hero: { ...settings.hero, eyebrow: line },
      expectedUpdatedAt: updatedAt,
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

test("what is typed while a save runs is kept, and saves next", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform/home");
  await expect(eyebrow(page)).toBeVisible({ timeout: 60_000 });

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(SETTINGS, async (route) => {
    if (route.request().method() === "PUT") await held;
    await route.continue();
  });
  const run = Date.now().toString(36);
  await eyebrow(page).fill(`First ${run}`);
  await save(page).click();
  await headline(page).fill(`Second ${run}`);
  // The save under way has not been forgotten: no second one beside it.
  await expect(save(page)).toBeDisabled();
  release();

  await expect(save(page)).toBeEnabled();
  await expect(headline(page)).toHaveValue(`Second ${run}`);
  await save(page).click();
  await expect(
    page.getByText(/Visitors see it on their next visit/u),
  ).toBeVisible();
  const { hero } = (await savedPage(page)).settings;
  expect(hero.eyebrow).toBe(`First ${run}`);
  expect(hero.headline).toBe(`Second ${run}`);
});

test("a saved page that cannot be read leaves the typing, and Discard shows it once it can", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform/home");
  await expect(headline(page)).toBeVisible({ timeout: 60_000 });
  const run = Date.now().toString(36);
  await headline(page).fill(`Mine ${run}`);
  await savedElsewhere(page, `Theirs ${run}`);

  let reads = 0;
  await page.route(SETTINGS, (route) => {
    if (route.request().method() !== "GET") return route.continue();
    reads += 1;
    return route.abort();
  });
  await save(page).click();
  await expect(
    page.getByText(/press Discard to see the saved page/u),
  ).toBeVisible();
  // Asked twice before it is given up.
  await expect.poll(() => reads, { timeout: 15_000 }).toBeGreaterThan(1);
  await page.waitForTimeout(500);
  await expect(headline(page)).toHaveValue(`Mine ${run}`);

  await page.getByRole("button", { name: "Discard" }).click();
  await expect(
    page.getByText("The home page settings could not be loaded."),
  ).toBeVisible();
  await page.unroute(SETTINGS);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(eyebrow(page)).toHaveValue(`Theirs ${run}`);
  await expect(headline(page)).not.toHaveValue(`Mine ${run}`);
});

test("a laptop video discarded before it was saved is not saved after all", async ({
  page,
  context,
  academy,
}) => {
  await academy.signInAsAdmin();
  await stubVideoUpload(context, crypto.randomUUID());
  await page.goto("/platform/home");
  await expect(headline(page)).toBeVisible({ timeout: 60_000 });

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let reads = 0;
  let saves = 0;
  await page.route(SETTINGS, async (route) => {
    if (route.request().method() === "PUT") saves += 1;
    else {
      reads += 1;
      await held;
    }
    await route.continue();
  });
  await page.getByRole("radio", { name: /^Upload/u }).check();
  await page
    .locator('input[type="file"][accept*="video"]')
    .setInputFiles(VIDEO_FILE);
  // The video is sent, and its save reads the page first.
  await expect.poll(() => reads, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Discard" }).click();
  const read = page.waitForResponse(SETTINGS);
  release();
  await read;
  await page.waitForTimeout(1_000);
  expect(saves).toBe(0);
  await expect(page.getByRole("button", { name: "Discard" })).toHaveCount(0);
});

test("a save under way cannot be discarded, and another laptop video waits for it", async ({
  page,
  context,
  academy,
}) => {
  await academy.signInAsAdmin();
  await stubVideoUpload(context, crypto.randomUUID());
  await page.goto("/platform/home");
  await expect(headline(page)).toBeVisible({ timeout: 60_000 });

  let release = () => {};
  let held = new Promise<void>((resolve) => (release = resolve));
  let saves = 0;
  await page.route(SETTINGS, async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    saves += 1;
    await held;
    // The uploaded video exists only here, so its save is answered here too.
    if (saves !== 2) return route.continue();
    const { expectedUpdatedAt, ...settings } = route.request().postDataJSON();
    await route.fulfill({
      headers: {
        "access-control-allow-origin": WEB_URL,
        "access-control-allow-credentials": "true",
      },
      json: { success: true, data: { settings, updatedAt: expectedUpdatedAt } },
    });
  });
  const discard = page.getByRole("button", { name: "Discard" });
  const run = Date.now().toString(36);
  await headline(page).fill(`Under way ${run}`);
  await save(page).click();
  await expect.poll(() => saves).toBe(1);
  await expect(discard).toBeDisabled();
  release();
  await expect(discard).toHaveCount(0);
  await expect(headline(page)).toHaveValue(`Under way ${run}`);

  // An uploaded video saves itself. Another one is chosen once it is saved.
  held = new Promise<void>((resolve) => (release = resolve));
  await page.getByRole("radio", { name: /^Upload/u }).check();
  await page
    .locator('input[type="file"][accept*="video"]')
    .setInputFiles(VIDEO_FILE);
  await expect.poll(() => saves, { timeout: 30_000 }).toBe(2);
  const lesson = page.getByRole("radio", { name: /^Default lesson/u });
  await expect(lesson).toBeDisabled();
  release();
  await expect(page.getByText(/^Laptop video saved/u)).toBeVisible();
  await lesson.check();
  await save(page).click();
  await expect(discard).toHaveCount(0);
  expect((await savedPage(page)).settings.heroVideo).toEqual({
    source: "default",
  });
});

test("the search title and description are saved and cleared", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/platform/home");
  const title = page.getByRole("textbox", { name: "Search title" });
  const description = page.getByRole("textbox", { name: "Search description" });
  await expect(title).toBeVisible({ timeout: 60_000 });
  const search = {
    title: `Courses "A" & <B> ${Date.now().toString(36)}`,
    description: "Learn at your own pace.",
  };
  await title.fill(search.title);
  await description.fill(search.description);
  await expect(page.getByText("You have unsaved changes.")).toBeVisible();
  await save(page).click();
  await expect(
    page.getByText(/Visitors see it on their next visit/u),
  ).toBeVisible();
  expect((await savedPage(page)).settings.search).toEqual(search);

  // Cleared again, nothing is left unsaved.
  await title.fill("");
  await description.fill("");
  await save(page).click();
  await expect(page.getByRole("button", { name: "Discard" })).toHaveCount(0);
  expect((await savedPage(page)).settings.search).toBeUndefined();
});
