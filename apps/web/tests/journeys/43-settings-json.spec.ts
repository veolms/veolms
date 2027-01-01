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

function journeySettings(accent = ACCENT) {
  const tokens = Object.fromEntries(
    THEME_TOKEN_KEYS.map((key) => [key.replace(/^--/u, ""), accent]),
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

function appliedBadge(page: Page) {
  return page.getByText("Applied", { exact: true });
}

async function applyJourneySettings(
  page: Page,
  accent = ACCENT,
): Promise<void> {
  await page.goto("/settings/settings.json");
  const editor = await expectSettingsJsonEditor(page);
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(
    JSON.stringify(journeySettings(accent), null, 2),
  );
  await expect(page.getByText("Valid", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByText("Saved and applied.", { exact: true }),
  ).toBeVisible();
  await expect(appliedBadge(page)).toBeVisible();
}

async function signOutThroughSidebar(page: Page, displayName: string) {
  await page
    .getByRole("complementary", { name: "Student navigation" })
    .getByRole("button", {
      name: new RegExp(`^${displayName}, .*Open profile menu$`, "u"),
    })
    .click();
  await page.getByRole("menuitem", { name: "Logout" }).click();
  const confirm = page.getByRole("dialog", { name: "Sign out?" });
  await confirm.getByRole("button", { name: "Sign out" }).click();
  await expect(
    page
      .getByRole("complementary", { name: "Student navigation" })
      .getByRole("button", { name: /^Login/u }),
  ).toBeVisible();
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

test("a learner's applied theme is restored on reload and again after a damaged local copy is discarded", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("theme_restore");
  await applyJourneySettings(page);

  // A reload restores the applied theme from its local copy; the editor
  // shows it as Applied without the learner pressing Apply again.
  await page.reload();
  await expectSettingsJsonEditor(page);
  await expect(appliedBadge(page)).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);

  // Damage the local copy with an invalid colour while leaving the saved
  // document intact. The damaged copy is not applied or kept, and the saved
  // document still comes back ready to apply.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((item) =>
      item.endsWith(":custom-theme-active-snapshot"),
    );
    if (!key) throw new Error("no active custom theme snapshot");
    const snapshot = JSON.parse(localStorage.getItem(key) ?? "null") as {
      document: { tokens: { dark: Record<string, string> } };
    };
    // The stored document is a ThemeDocument, whose token keys carry the CSS
    // `--` prefix; a var() reference is not a parseable color in v1.
    snapshot.document.tokens.dark["--accent"] = "var(--accent)";
    localStorage.setItem(key, JSON.stringify(snapshot));
  });
  await page.reload();
  await expectSettingsJsonEditor(page);
  await expect(appliedBadge(page)).toHaveCount(0);
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);

  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("Applied.", { exact: true })).toBeVisible();
  await expect(appliedBadge(page)).toBeVisible();
  await page.reload();
  await expectSettingsJsonEditor(page);
  await expect(appliedBadge(page)).toBeVisible();
});

test("an applied theme is restored after a slow or failed session check", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("theme_patient");
  await applyJourneySettings(page);

  // The session check is slow: the page waits for it, then shows the theme.
  let releaseSessionCheck = () => {};
  const sessionCheckWaiting = new Promise<void>((resolve) => {
    releaseSessionCheck = resolve;
  });
  let holdSessionCheck = true;
  await page.route("**/v1/auth/me", async (route) => {
    if (holdSessionCheck) {
      holdSessionCheck = false;
      await sessionCheckWaiting;
    }
    await route.continue();
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("complementary", { name: "Student navigation" }),
  ).toBeVisible();
  releaseSessionCheck();
  await expectSettingsJsonEditor(page);
  await expect(appliedBadge(page)).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);

  // The session check cannot reach the API: opening the editor is refused
  // for now, and once the check works again the account's theme is still
  // there to restore.
  await page.unroute("**/v1/auth/me");
  let failedChecks = 0;
  await page.route("**/v1/auth/me", async (route) => {
    failedChecks += 1;
    await route.abort("internetdisconnected");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect
    .poll(() => failedChecks, { message: "the session check is attempted" })
    .toBeGreaterThan(0);
  await page.unroute("**/v1/auth/me");
  await page.reload();
  await expectSettingsJsonEditor(page);
  await expect(appliedBadge(page)).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);
});

test("one account's applied theme is not restored for another account in the same browser", async ({
  page,
  academy,
}) => {
  const first = await academy.signedInLearner("theme_first");
  await applyJourneySettings(page);

  await page.goto("/settings/appearance");
  await expect(
    page.getByRole("heading", { name: "Appearance", exact: true }),
  ).toBeVisible();
  await signOutThroughSidebar(page, first.displayName);

  const second = await academy.createLearner("theme_second");
  await academy.signInAs(second);
  await page.goto("/settings/settings.json");
  await expectSettingsJsonEditor(page);
  await expect(appliedBadge(page)).toHaveCount(0);
  expect(darkTokens(await exportedSettings(page))["accent"]).not.toBe(ACCENT);

  // The first account's own copy is still theirs when they come back.
  await page.goto("/settings/appearance");
  await expect(
    page.getByRole("heading", { name: "Appearance", exact: true }),
  ).toBeVisible();
  await signOutThroughSidebar(page, second.displayName);
  // The first session was ended when the account signed out above; a fresh
  // session for the same account signs it back in.
  const firstAgain = await academy.onAnotherDevice(first);
  await academy.signInAs(firstAgain);
  await page.goto("/settings/settings.json");
  await expectSettingsJsonEditor(page);
  await expect(appliedBadge(page)).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);
});

test("a stale identity hint cannot supply another account's applied theme", async ({
  page,
  academy,
}) => {
  const first = await academy.signedInLearner("theme_hint_first");
  await applyJourneySettings(page);

  // The tab still remembers the first account's hint and local snapshot,
  // while the session cookie now belongs to a second account with no file.
  const second = await academy.createLearner("theme_hint_second");
  await academy.signInAs(second);
  await page.goto("/settings/settings.json");
  await expectSettingsJsonEditor(page);
  await expect(appliedBadge(page)).toHaveCount(0);
  expect(darkTokens(await exportedSettings(page))["accent"]).not.toBe(ACCENT);

  // The first account's own copy is still theirs when they return.
  const firstAgain = await academy.onAnotherDevice(first);
  await academy.signInAs(firstAgain);
  await page.goto("/settings/settings.json");
  await expectSettingsJsonEditor(page);
  await expect(appliedBadge(page)).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);
});

test("choosing a built-in palette replaces the applied theme and updates settings.json", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("theme_palette_switch");
  await applyJourneySettings(page);

  await page.goto("/settings/appearance");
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

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Appearance", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "settings.json" }).click();
  await expectSettingsJsonEditor(page);
  await expect(appliedBadge(page)).toHaveCount(0);
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(
    MIDNIGHT_DARK_ACCENT,
  );
});

test("clicking outside the theme history panel closes it", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("history_outside");
  await page.goto("/settings/settings.json");
  await expectSettingsJsonEditor(page);

  const historyPanel = page.getByRole("dialog", {
    name: "Theme revision history",
  });
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(historyPanel).toBeVisible();

  // Clicking inside the panel keeps it open.
  await page
    .getByRole("heading", { name: "Theme history", exact: true })
    .click();
  await expect(historyPanel).toBeVisible();

  // Clicking the backdrop outside the panel closes it.
  await page.mouse.click(20, 300);
  await expect(historyPanel).toHaveCount(0);
});

test("reverting from history applies the theme immediately and does not duplicate the revision", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("history_revert");
  await applyJourneySettings(page, ACCENT);
  await applyJourneySettings(page, "#654321");
  await expect(page.getByText(/Synced · revision 2/u)).toBeVisible();

  await page.getByRole("button", { name: "History", exact: true }).click();
  const historyPanel = page.getByRole("dialog", {
    name: "Theme revision history",
  });
  await expect(historyPanel).toBeVisible();
  const revisions = historyPanel.getByRole("listitem");
  await expect(revisions).toHaveCount(2);

  // Reverting is the restore action: no second Apply click is needed, and the
  // already-recorded theme is not added to history again.
  await revisions
    .filter({ hasText: "Revision 1" })
    .getByRole("button", { name: "Revert", exact: true })
    .click();
  await expect(page.getByText("Reverted to revision 1.")).toBeVisible();
  await expect(page.getByText(/Synced · revision 3/u)).toBeVisible();
  await expect(revisions).toHaveCount(2);

  await historyPanel.getByRole("button", { name: "Close" }).click();
  await expect(historyPanel).toHaveCount(0);
  await expect(appliedBadge(page)).toBeVisible();
  expect(darkTokens(await exportedSettings(page))["accent"]).toBe(ACCENT);
});

test("history opened before the first Apply shows it afterwards, and a press renames it", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("history_first");
  await page.goto("/settings/settings.json");
  const editor = await expectSettingsJsonEditor(page);
  const history = page.getByRole("dialog", { name: "Theme revision history" });
  const open = page.getByRole("button", { name: "History", exact: true });
  await open.click();
  await expect(history.getByText("No revisions yet.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(history).toHaveCount(0);
  await expect(open).toBeFocused();

  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(JSON.stringify(journeySettings(), null, 2));
  await expect(page.getByText("Valid", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByText("Saved and applied.")).toBeVisible();

  await open.click();
  await history
    .getByRole("button", { name: "Revision 1", exact: true })
    .click();
  const name = history.getByRole("textbox", { name: "Revision name" });
  await name.fill("Evening");
  await name.press("Enter");
  await expect(
    history.getByRole("button", { name: "Evening", exact: true }),
  ).toBeVisible();
});

test("reverting over unsaved text asks first, and is painted when the editor was left", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("history_leave");
  await applyJourneySettings(page, ACCENT);
  await applyJourneySettings(page, "#654321");
  const accent = () =>
    page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--accent").trim(),
    );
  expect(await accent()).toBe("#654321");

  const editor = await expectSettingsJsonEditor(page);
  await editor.focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText("{ not finished");
  await page.getByRole("button", { name: "History", exact: true }).click();
  const history = page.getByRole("dialog", { name: "Theme revision history" });
  const revert = history
    .getByRole("listitem")
    .filter({ hasText: "Revision 1" })
    .getByRole("button", { name: "Revert", exact: true });
  const question = page.getByRole("dialog", {
    name: "Replace your unsaved changes?",
  });
  await revert.click();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  await expect(history).toBeVisible();
  expect(await accent()).toBe("#654321");

  // Held on its way back, while the learner goes to another settings page.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reached = () => {};
  const applying = new Promise<void>((resolve) => {
    reached = resolve;
  });
  await page.route("**/v1/settings/apply", async (route) => {
    const response = await route.fetch();
    reached();
    await held;
    await route.fulfill({ response });
  });
  await revert.click();
  await question.getByRole("button", { name: "Replace" }).click();
  await applying;
  await page.keyboard.press("Escape");
  await expect(history).toHaveCount(0);
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page).toHaveURL(/\/settings\/appearance$/u);
  release();
  await expect.poll(accent).toBe(ACCENT);
});

test("a revert that is refused shows why, with 'Load latest' in reach", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("history_refused");
  await applyJourneySettings(page, ACCENT);
  await expectSettingsJsonEditor(page);
  await page.route("**/v1/settings/apply", (route) =>
    route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        success: false,
        error: {
          code: "SETTINGS_CONFLICT",
          message: "Settings changed somewhere else.",
        },
      }),
    }),
  );
  await page.getByRole("button", { name: "History", exact: true }).click();
  const history = page.getByRole("dialog", { name: "Theme revision history" });
  await history.getByRole("button", { name: "Revert", exact: true }).click();
  await expect(history).toHaveCount(0);
  const reason = page.getByText("Settings changed somewhere else.");
  await expect(reason).toBeVisible();
  await page.getByRole("button", { name: "Load latest" }).click();
  await expect(reason).toHaveCount(0);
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
