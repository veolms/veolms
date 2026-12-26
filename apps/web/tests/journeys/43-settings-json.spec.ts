/**
 * settings.json: a learner opens Settings' single JSON file, replaces the
 * theme method with their own dark palette, applies it, and finds the same
 * theme again after the local copy is gone because the database still has it.
 */
import type { SettingsResponse } from "@veolms/contracts";
import { readFile } from "node:fs/promises";

import { THEME_TOKEN_KEYS } from "@veolms/contracts/theme-tokens";
import type { Page } from "@playwright/test";

import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const SETTINGS_JSON_URL = /\/settings\/settings\.json$/u;
const ACCENT = "#123456";
// Dark `--accent` from midnight.css, serialized by palette extraction.
const MIDNIGHT_DARK_ACCENT = "rgb(65, 102, 212)";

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

/** Reads the document currently on screen through the learner's Export. */
async function exportedSettings(page: Page): Promise<Record<string, unknown>> {
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("settings.json");
  const exportedPath = await download.path();
  expect(exportedPath).not.toBeNull();
  return JSON.parse(await readFile(exportedPath!, "utf8")) as Record<
    string,
    unknown
  >;
}

function darkTokens(document: Record<string, unknown>): Record<string, string> {
  const theme = document.theme as {
    dark?: Record<string, string>;
  };
  return theme.dark ?? {};
}

async function importSettingsFile(page: Page, name: string, document: unknown) {
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(document, null, 2)),
  });
}

test("a learner edits settings.json, applies the theme, and finds it after the local copy is gone", async ({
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

  // A reload restores the last applied document from this browser's local
  // snapshot before the API answers.
  await page.reload();
  await expectSettingsJsonEditor(page);
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);

  // Drop the local copy: the database still has the theme, so opening the
  // file shows it and Apply paints it again.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expectSettingsJsonEditor(page);
  await expect(page.getByText(/Synced · revision 1/u)).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);

  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("Applied.", { exact: true })).toBeVisible();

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
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(
    MIDNIGHT_DARK_ACCENT,
  );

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

test("a learner writes a color name and keeps the name after saving", async ({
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

  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByText("Saved and applied.", { exact: true }),
  ).toBeVisible();

  // The server keeps the name as written, so it comes back after a reload.
  await page.reload();
  await expectSettingsJsonEditor(page);
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe("green");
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
  const exportedDocument = await exportedSettings(page);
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
  await importSettingsFile(page, "settings.json", {
    theme: { dark: importedTokens },
  });
  await expect(
    page.getByText("Loaded settings.json. Apply to save it.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Valid", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(
    importedAccent,
  );

  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByText("Saved and applied.", { exact: true }),
  ).toBeVisible();

  // A file that is not a valid theme is refused with the reason, and the
  // document that was already on screen is left alone.
  await importSettingsFile(page, "broken.json", {
    theme: {
      dark: { ...importedTokens, accent: "var(--accent)" },
    },
  });
  const alert = page.getByRole("alert").filter({ hasText: "Could not import" });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("/theme/dark/accent");
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(
    importedAccent,
  );

  // The server still has the imported theme; Apply was not undone.
  await page.reload();
  await expectSettingsJsonEditor(page);
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(
    importedAccent,
  );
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
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(
    droppedAccent,
  );
  await expect(
    page.getByText("Drop settings.json here", { exact: true }),
  ).toHaveCount(0);
});

test("leaving settings.json with unsaved changes asks first, and a save still running is applied", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("early_leaver");
  await page.goto("/settings/settings.json");
  const editor = await expectSettingsJsonEditor(page);

  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(JSON.stringify(journeySettings(), null, 2));
  await expect(
    page.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();

  // "Stay" keeps the page and the text that was typed.
  const back = page.getByRole("button", { name: "Appearance", exact: true });
  const question = page.getByRole("alertdialog", {
    name: "Leave without saving?",
  });
  await back.click();
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(question).toHaveCount(0);
  await expectSettingsJsonEditor(page);
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);

  // Leaving while the save is still running: the theme is applied when the
  // answer arrives, although the editor is gone.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => /\/settings$/u.test(url.pathname),
    async (route) => {
      if (route.request().method() === "POST") await held;
      await route.fallback();
    },
  );
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await back.click();
  await question.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/\/settings\/appearance$/u);
  release();
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement)
          .getPropertyValue("--accent")
          .trim(),
      ),
    )
    .toBe(ACCENT);
});

test("'Load latest' that cannot reach the server says so and keeps the typed text", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("offline_typer");
  await page.goto("/settings/settings.json");
  const editor = await expectSettingsJsonEditor(page);

  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(JSON.stringify(journeySettings(), null, 2));
  await page.route(
    (url) =>
      url.port === String(PORTS.api) && /\/settings$/u.test(url.pathname),
    (route) => route.abort(),
  );
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const load = page.getByRole("button", { name: "Load latest" });
  await load.click();
  await expect(load).toHaveCount(0);
  await expect(load).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);
});

test("exporting leaves the failed save's message and 'Load latest'", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("export_first");
  await page.goto("/settings/settings.json");
  const editor = await expectSettingsJsonEditor(page);

  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(JSON.stringify(journeySettings(), null, 2));
  await page.route(
    (url) =>
      url.port === String(PORTS.api) && /\/settings$/u.test(url.pathname),
    (route) => route.abort(),
  );
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const load = page.getByRole("button", { name: "Load latest" });
  await expect(load).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);
  await expect(load).toBeVisible();
});

test("cancelling an import leaves the failed save's message and 'Load latest'", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("import_changer");
  await page.goto("/settings/settings.json");
  const editor = await expectSettingsJsonEditor(page);

  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(JSON.stringify(journeySettings(), null, 2));
  await page.route(
    (url) =>
      url.port === String(PORTS.api) && /\/settings$/u.test(url.pathname),
    (route) => route.abort(),
  );
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const load = page.getByRole("button", { name: "Load latest" });
  await expect(load).toBeVisible();

  const question = page.getByRole("dialog", {
    name: "Replace your unsaved changes?",
  });
  const importOther = () =>
    importSettingsFile(
      page,
      "settings.json",
      JSON.parse(
        JSON.stringify(journeySettings()).replaceAll(ACCENT, "#0f5132"),
      ),
    );
  await importOther();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toBeHidden();
  await expect(load).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);

  await importOther();
  await question.getByRole("button", { name: "Replace" }).click();
  await expect(
    page.getByText("Loaded settings.json. Apply to save it.", { exact: true }),
  ).toBeVisible();
  await expect(load).toHaveCount(0);
});

test("a save that fails while 'Load latest' reads is not hidden by an older message", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("newer_error");
  await page.goto("/settings/settings.json");
  const editor = await expectSettingsJsonEditor(page);
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(JSON.stringify(journeySettings(), null, 2));
  await importSettingsFile(page, "settings.json", { broken: true });
  const older = page.getByText(/Could not import settings\.json/u);
  await expect(older).toBeVisible();

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) =>
      url.port === String(PORTS.api) && /\/settings$/u.test(url.pathname),
    async (route) => {
      if (route.request().method() === "POST") return route.abort();
      await held;
      return route.continue();
    },
  );
  const load = page.getByRole("button", { name: "Load latest" });
  await load.click();
  await expect(load).toHaveCount(0);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(load).toBeVisible();
  release();
  const question = page.getByRole("dialog", {
    name: "Load the latest version?",
  });
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  await expect(load).toBeVisible();
  await expect(older).toHaveCount(0);
});

test("'Load latest' asks before it replaces typed text with a version saved somewhere else", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("two_devices");
  await page.goto("/settings/settings.json");
  const editor = await expectSettingsJsonEditor(page);
  const typeAccent = async (accent: string) => {
    await editor.focus();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText(
      JSON.stringify(journeySettings(), null, 2).replaceAll(ACCENT, accent),
    );
  };
  const apply = page.getByRole("button", { name: "Apply", exact: true });
  await typeAccent(ACCENT);
  await apply.click();
  await expect(
    page.getByText("Saved and applied.", { exact: true }),
  ).toBeVisible();

  // The same learner saves another accent on a second device.
  const settingsUrl = `http://127.0.0.1:${PORTS.api}/v1/settings`;
  const saved = (await (await page.request.get(settingsUrl)).json()) as {
    data: SettingsResponse;
  };
  const elsewhere = await page.request.put(settingsUrl, {
    headers: { origin: `http://127.0.0.1:${PORTS.web}` },
    data: {
      revision: saved.data.settings!.revision,
      settings: JSON.parse(
        JSON.stringify(saved.data.settings!.settings).replaceAll(
          ACCENT,
          "#445566",
        ),
      ),
    },
  });
  expect(elsewhere.ok()).toBe(true);

  await typeAccent("#778899");
  await apply.click();
  const load = page.getByRole("alert").getByRole("button", {
    name: "Load latest",
  });
  const question = page.getByRole("dialog", {
    name: "Load the latest version?",
  });
  await load.click();
  await question.getByRole("button", { name: "Cancel" }).click();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe("#778899");

  // Keeping the text does not let the next save overwrite the newer version.
  await apply.click();
  await load.click();
  await question.getByRole("button", { name: "Load latest" }).click();
  await expect(page.getByText(/Synced · revision 2/u)).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe("#445566");
});
