/**
 * settings.json: a learner opens Settings' single JSON file, replaces the
 * theme method with their own dark palette, applies it, and finds the same
 * theme again after the local copy is gone because the database still has it.
 */
import { THEME_TOKEN_KEYS } from "@veolms/contracts/theme-tokens";
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

const SETTINGS_JSON_URL = /\/settings\/settings\.json$/u;
const ACCENT = "#123456";

function journeySettings() {
  const tokens = Object.fromEntries(
    THEME_TOKEN_KEYS.map((key) => [key, ACCENT]),
  );
  return {
    settingsVersion: 1,
    methods: {
      theme: {
        schemaVersion: 1,
        name: "Journey theme",
        tokens: { dark: tokens },
      },
    },
  };
}

function accentOnRoot(page: Page) {
  return page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--accent")
      .trim(),
  );
}

async function expectSettingsJsonEditor(page: Page) {
  await expect(page).toHaveURL(SETTINGS_JSON_URL);
  await expect(
    page.getByRole("heading", { name: "settings.json", level: 2 }),
  ).toBeVisible();
  // The file stands on its own: the section tabs are not part of it.
  await expect(
    page.getByRole("tablist", { name: "Settings sections" }),
  ).toHaveCount(0);
  const editor = page.getByRole("textbox", {
    name: "settings.json document",
  });
  await expect(editor).toBeVisible();
  return editor;
}

test("a learner edits settings.json, applies the theme, and finds it after signing in again", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("theme_maker");

  await page.goto("/settings/appearance");
  await expect(
    page.getByRole("heading", { name: "Appearance", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Customize themes")).toHaveCount(0);

  await page.getByRole("button", { name: "settings.json" }).click();
  const editor = await expectSettingsJsonEditor(page);

  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(JSON.stringify(journeySettings(), null, 2));

  await expect(page.getByText("Journey theme", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByText("Saved and applied.", { exact: true }),
  ).toBeVisible();

  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    /.+/u,
  );
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => accentOnRoot(page)).toBe(ACCENT);

  // A reload restores the last applied document from this browser's local
  // snapshot before the API answers.
  await page.reload();
  await expectSettingsJsonEditor(page);
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    /.+/u,
  );
  await expect.poll(() => accentOnRoot(page)).toBe(ACCENT);

  // Drop the local copy: the database still has the theme, so opening the
  // file shows it and Apply paints it again.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expectSettingsJsonEditor(page);
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-custom-theme",
    /.+/u,
  );
  await expect(page.getByText("Journey theme", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("Applied.", { exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    /.+/u,
  );
  await expect.poll(() => accentOnRoot(page)).toBe(ACCENT);
});
