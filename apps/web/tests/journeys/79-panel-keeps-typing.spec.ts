/**
 * Turning a phone or narrowing a laptop window changes the frame around the
 * side panel, not what is in it: what was typed stays, and closing still asks.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

/** Resized, and the page has seen it: the old form cannot answer for the new. */
async function resize(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
}

for (const { change, from, to } of [
  {
    change: "turning a phone",
    from: { width: 390, height: 844 },
    to: { width: 844, height: 390 },
  },
  {
    change: "narrowing a laptop window",
    from: { width: 1440, height: 900 },
    to: { width: 1000, height: 800 },
  },
]) {
  test(`${change} keeps what is typed in Add student, and so does Close until Cancel`, async ({
    page,
    academy,
  }) => {
    await page.setViewportSize(from);
    await academy.signInAsAdmin();
    await page.goto("/students");
    await page
      .getByRole("button", { name: "Add student" })
      .first()
      .click({ timeout: 60_000 });
    const name = page.getByRole("textbox", { name: "Name" });
    const email = page.getByRole("textbox", { name: "Email" });
    await name.fill("Ada Lovelace");
    await email.fill("ada@example.com");

    for (const size of [to, from, to]) {
      await resize(page, size);
      await expect(name).toHaveValue("Ada Lovelace");
      await expect(email).toHaveValue("ada@example.com");
      await expect(email).toBeFocused();
    }

    const close = page.getByRole("button", { name: "Close panel" });
    const add = page.getByRole("button", { name: "Add student" }).first();
    await close.click();
    await expect(name).toBeHidden();
    await add.click();
    await expect(name).toHaveValue("Ada Lovelace");
    await expect(email).toHaveValue("ada@example.com");

    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(name).toBeHidden();
    await add.click();
    await expect(name).toHaveValue("");
  });
}
