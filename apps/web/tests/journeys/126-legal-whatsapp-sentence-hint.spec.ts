/**
 * Platform → Legal pages: an academy's own saved Privacy page that lacks the
 * sentence about the kept WhatsApp stop gets a hint with the sentence to
 * copy. The saved text is not changed; the hint goes once the text has it.
 */
import type { Page } from "@playwright/test";

import { PORTS, WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const PAGES = `http://127.0.0.1:${PORTS.api}/v1/platform/legal-pages`;
const OWN_TEXT = "## What we keep {#keep}\n\nWe keep your email address.";

async function save(page: Page, slug: string, markdown: string) {
  const saved = await page.request.put(`${PAGES}/${slug}`, {
    headers: { origin: WEB_URL },
    data: {
      title: "Privacy",
      description: "How we handle your data.",
      heading: "Privacy Policy",
      effective: "",
      markdown,
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
}

async function reset(page: Page) {
  for (const slug of ["privacy", "delete-account", "terms"])
    await page.request.delete(`${PAGES}/${slug}`, {
      headers: { origin: WEB_URL },
    });
}

async function open(page: Page, name: RegExp) {
  await page.goto("/platform/legal");
  const box = page.getByRole("button", { name: /^Page to edit/u });
  await expect(box).toBeVisible({ timeout: 60_000 });
  // The list closes when the page scrolls: let the scroll end first.
  await box.scrollIntoViewIfNeeded();
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
  await box.click();
  await page.getByRole("option", { name }).click();
  await expect(page.getByRole("textbox", { name: "Page title" })).toBeVisible();
}

test("an own Privacy page without the WhatsApp sentence gets it to copy, and no hint once it has it", async ({
  page,
  academy,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await academy.signInAsAdmin();
  const hint = page.getByRole("note").filter({
    hasText: "One sentence is missing in your text",
  });
  // A run that was cut off may have left its pages behind.
  await reset(page);
  try {
    // The built-in page has the sentence: nothing to say.
    await open(page, /Privacy/u);
    await expect(page.getByText(/Showing the built-in text/u)).toBeVisible();
    await expect(hint).toHaveCount(0);

    await save(page, "privacy", OWN_TEXT);
    await open(page, /Privacy/u);
    await expect(hint).toBeVisible();
    await hint.getByRole("button", { name: "Copy sentence" }).click();
    await expect(hint.getByRole("button", { name: "Copied" })).toBeVisible();
    const sentence = await page.evaluate(() => navigator.clipboard.readText());
    expect(sentence).toMatch(/^If you had stopped our WhatsApp offers, /u);
    await expect(hint).toContainText(sentence);
    // The other page about deletion gets it too; any other page does not.
    await save(page, "delete-account", OWN_TEXT);
    await open(page, /Delete/u);
    await expect(page.getByText(/Showing the text saved here/u)).toBeVisible();
    await expect(hint).toBeVisible();
    await save(page, "terms", OWN_TEXT);
    await open(page, /Terms/u);
    await expect(page.getByText(/Showing the text saved here/u)).toBeVisible();
    await expect(hint).toHaveCount(0);

    // Pasted into their own text, wrapped as an editor may wrap it.
    await save(
      page,
      "privacy",
      `${OWN_TEXT}\n\n${sentence.replace(/, /gu, ",\n")}`,
    );
    await open(page, /Privacy/u);
    await expect(page.getByText(/Showing the text saved here/u)).toBeVisible();
    await expect(hint).toHaveCount(0);
  } finally {
    await reset(page);
  }
});
