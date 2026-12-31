/**
 * What is typed right after a press on Reply or Team note goes into that box,
 * from the first letter on. None goes to the page, where S, A, P and C open
 * the report's Status, Assignee, Priority and Category.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

const WORDS = "Sara can play it again";

/** Presses, and types on while the page is still busy with the press. */
async function pressAndType(page: Page, name: string) {
  const tab = page
    .locator('[aria-label="Report details"]')
    .getByRole("tab", { name });
  const box = (await tab.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Not one after the other: the letters wait behind the press, as they do
  // for someone who types faster than the page draws.
  await Promise.all([
    page.mouse.down(),
    page.mouse.up(),
    page.keyboard.type(WORDS),
  ]);
}

test("the first letters after a press on Reply or Team note are kept", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("first_letters");
  const sent = await page.request.post(`${API}/support/tickets`, {
    data: { kind: "problem", category: "bug", content: "The video stops" },
  });
  const { data } = (await sent.json()) as { data: { id: string } };
  await page.context().clearCookies();
  await academy.signInAsAdmin();
  await page.goto(`/support-inbox?ticket=${data.id}`);

  const panel = page.locator('[aria-label="Report details"]');
  const box = (name: string) => panel.getByRole("textbox", { name });
  await expect(box("Your reply")).toBeVisible();
  // A slow laptop: the page needs a moment for each press.
  const browser = await page.context().newCDPSession(page);
  await browser.send("Emulation.setCPUThrottlingRate", { rate: 4 });

  await pressAndType(page, "Team note");
  await expect(box("Team note")).toHaveText(WORDS);
  await pressAndType(page, "Reply");
  await expect(box("Your reply")).toHaveText(WORDS);
  // Pressed again with its box already open: the words go on in it.
  await pressAndType(page, "Reply");
  await expect(box("Your reply")).toHaveText(WORDS + WORDS);
  await expect(page.getByRole("listbox")).toHaveCount(0);
});
