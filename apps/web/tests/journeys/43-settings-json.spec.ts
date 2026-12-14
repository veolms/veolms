/**
 * settings.json: a learner opens Settings' single JSON file, replaces the
 * theme method with their own dark palette, applies it, and finds the same
 * theme again after the local copy is gone because the database still has it.
 */
import { readFile } from "node:fs/promises";

import { THEME_TOKEN_KEYS } from "@veolms/contracts/theme-tokens";
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

const SETTINGS_JSON_URL = /\/settings\/settings\.json$/u;
const ACCENT = "#123456";

function journeySettings() {
  const tokens = Object.fromEntries(
    THEME_TOKEN_KEYS.map((key) => [key.replace(/^--/u, ""), ACCENT]),
  );
  return {
    theme: {
      dark: tokens,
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
  // The editor is a lazy chunk, and a fresh browser context compiles it from
  // the dev server; the first open can take longer than the default wait.
  await expect(editor).toBeVisible({ timeout: 90_000 });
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
  await expect(page.getByText(/Synced · revision 1/u)).toBeVisible();

  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("Applied.", { exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute(
    "data-custom-theme",
    /.+/u,
  );
  await expect.poll(() => accentOnRoot(page)).toBe(ACCENT);

  // Choosing a built-in palette by hand is also a change to the one
  // settings.json: reopening the file shows that palette, not the old one.
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Appearance", exact: true }),
  ).toBeVisible();
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      /\/settings$/u.test(new URL(response.url()).pathname),
  );
  await page.getByRole("radio", { name: /Midnight Azure/u }).click();
  await saved;

  await page.getByRole("button", { name: "settings.json" }).click();
  await expectSettingsJsonEditor(page);
  await expect(page.getByText(/Synced · revision 2/u)).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute(
    "data-custom-theme",
    /.+/u,
  );
  await expect
    .poll(() =>
      page.evaluate(() =>
        document
          .querySelector(".monaco-editor .view-lines")
          ?.textContent?.replaceAll("\u00a0", " ")
          // The color swatch is injected as a non-breaking space, so a token
          // can show two spaces after its colon. Compare the text a person
          // reads, not the decoration's spacing.
          .replace(/\s+/gu, " "),
      ),
    )
    .toContain('"accent": "rgb(38, 72, 159)"');

  // Ctrl+Space asks the file for completions. Inside `dark`, the schema
  // offers the palette keys without the CSS `--` prefix. Insert the prefix as
  // one edit so JSON auto-closing cannot reposition the caret mid-assertion.
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText('{"theme":{"dark":{');
  await page.keyboard.press("Control+Space");
  const suggestions = page.getByRole("listbox", { name: "Suggest" });
  await expect(suggestions).toBeVisible();
  await expect(suggestions).toContainText("accent");
});

test("a learner writes a color name, opens its picker, and keeps the name after saving", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("color_namer");
  await page.goto("/settings/settings.json");
  const editor = await expectSettingsJsonEditor(page);

  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  const tokens = Object.fromEntries(
    THEME_TOKEN_KEYS.map((key) => [
      key.replace(/^--/u, ""),
      key === "--accent" ? "green" : ACCENT,
    ]),
  );
  await page.keyboard.insertText(
    JSON.stringify({ theme: { dark: tokens } }, null, 2),
  );
  await expect(page.getByText("Valid", { exact: true })).toBeVisible({
    timeout: 15_000,
  });

  // A name gets the same swatch and picker as a hex value. The picker is a
  // canvas widget with no accessible role, so its class is the only handle.
  await page.keyboard.press("Control+Home");
  const swatch = page.locator(".colorpicker-color-decoration").first();
  await expect(swatch).toBeVisible();
  await swatch.hover();
  await expect(page.locator(".colorpicker-widget")).toBeVisible();

  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByText("Saved and applied.", { exact: true }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => accentOnRoot(page)).toBe("green");

  // The server keeps the name as written, so it comes back after a reload.
  await page.reload();
  await expectSettingsJsonEditor(page);
  await expect
    .poll(() =>
      page.evaluate(() =>
        document
          .querySelector(".monaco-editor .view-lines")
          ?.textContent?.replaceAll("\u00a0", " ")
          .replace(/\s+/gu, " "),
      ),
    )
    .toContain('"accent": "green"');
});

test("a learner exports settings.json, imports a valid file, and refuses a broken one", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("file_trader");
  await page.goto("/settings/settings.json");
  await expectSettingsJsonEditor(page);

  // Export hands back the same plain JSON the editor holds, so it can be
  // kept on another machine and opened in any text editor.
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("settings.json");
  const exportedPath = await download.path();
  expect(exportedPath).not.toBeNull();
  const exported = await readFile(exportedPath!, "utf8");
  const exportedDocument = JSON.parse(exported) as Record<string, unknown>;
  expect(Object.keys(exportedDocument)).toContain("theme");

  // A valid file replaces the document on screen, but it is only saved when
  // the learner presses Apply.
  const importedAccent = "#0f5132";
  const importedTokens = Object.fromEntries(
    THEME_TOKEN_KEYS.map((key) => [
      key.replace(/^--/u, ""),
      key === "--accent" ? importedAccent : ACCENT,
    ]),
  );
  const file = page.locator('input[type="file"]');
  await file.setInputFiles({
    name: "settings.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({ theme: { dark: importedTokens } }, null, 2),
    ),
  });
  await expect(
    page.getByText("Loaded settings.json. Apply to save it.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Valid", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        document
          .querySelector(".monaco-editor .view-lines")
          ?.textContent?.replaceAll("\u00a0", " ")
          .replace(/\s+/gu, " "),
      ),
    )
    .toContain(`"accent": "${importedAccent}"`);

  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByText("Saved and applied.", { exact: true }),
  ).toBeVisible();
  await expect.poll(() => accentOnRoot(page)).toBe(importedAccent);

  // A file that is not a valid theme is refused with the reason, and the
  // document that was already on screen is left alone.
  await file.setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        theme: {
          dark: { ...importedTokens, accent: "var(--accent)" },
        },
      }),
    ),
  });
  const alert = page.getByRole("alert").filter({ hasText: "Could not import" });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("/theme/dark/accent");
  await expect
    .poll(() =>
      page.evaluate(() =>
        document
          .querySelector(".monaco-editor .view-lines")
          ?.textContent?.replaceAll("\u00a0", " ")
          .replace(/\s+/gu, " "),
      ),
    )
    .toContain(`"accent": "${importedAccent}"`);

  // The server still has the imported theme; Apply was not undone.
  await page.reload();
  await expectSettingsJsonEditor(page);
  await expect.poll(() => accentOnRoot(page)).toBe(importedAccent);
});

test("a learner drags a settings file onto the editor and it loads", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("file_dropper");
  await page.goto("/settings/settings.json");
  await expectSettingsJsonEditor(page);

  const droppedAccent = "#0f5132";
  const droppedTokens = Object.fromEntries(
    THEME_TOKEN_KEYS.map((key) => [
      key.replace(/^--/u, ""),
      key === "--accent" ? droppedAccent : ACCENT,
    ]),
  );
  const dataTransfer = await page.evaluateHandle(
    (content) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([content], "settings.json", {
          type: "application/json",
        }),
      );
      return transfer;
    },
    JSON.stringify({ theme: { dark: droppedTokens } }, null, 2),
  );

  const card = page.getByRole("region", { name: "settings.json editor" });
  await card.dispatchEvent("dragenter", { dataTransfer });
  await expect(
    page.getByText("Drop settings.json here", { exact: true }),
  ).toBeVisible();

  await card.dispatchEvent("drop", { dataTransfer });
  await expect(
    page.getByText("Loaded settings.json. Apply to save it.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Valid", { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        document
          .querySelector(".monaco-editor .view-lines")
          ?.textContent?.replaceAll("\u00a0", " ")
          .replace(/\s+/gu, " "),
      ),
    )
    .toContain(`"accent": "${droppedAccent}"`);
  await expect(
    page.getByText("Drop settings.json here", { exact: true }),
  ).toHaveCount(0);
});
