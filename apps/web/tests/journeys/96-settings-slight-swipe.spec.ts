/**
 * Scrolling a Settings section with a thumb is never perfectly straight. A
 * slight sideways slip used to open the next section, however short it was,
 * when the finger left the screen quickly. Only a clear sideways swipe may.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

type Point = { x: number; y: number };

/** A quick finger drag (well under 300 ms) through the given points. */
async function flick(
  page: Page,
  [start, ...moves]: [Point, ...Point[]],
  { everyMove = false } = {},
) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", point?: Point) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: point ? [{ ...point, id: 1 }] : [],
    });
  // A frame apart, so the page sees each move, but never waiting for the
  // page's answer, so the finger stays quick.
  const sent = [send("touchStart", start)];
  for (const point of moves) {
    await page.waitForTimeout(20);
    const move = send("touchMove", point);
    sent.push(move);
    // A busy browser joins moves into one, and a swipe seen as a single
    // move is not followed: wait until the page has had this one.
    if (everyMove) await move;
  }
  sent.push(send("touchEnd"));
  await Promise.all(sent);
  await cdp.detach();
}

const openSection = (page: Page) =>
  page.locator("#settings-tab-panel").getAttribute("data-settings-tab");

async function openSecurity(page: Page) {
  await page.goto("/settings/security", { waitUntil: "networkidle" });
  await expect(
    page.getByRole("heading", { name: "Active sessions" }),
  ).toBeVisible();
  await expect(
    page.locator('#settings-tab-panel [data-slides-ready="true"]'),
  ).toBeVisible();
}

const x = 300;
const y = 600;
const slips: Record<string, [Point, ...Point[]]> = {
  "a short sideways slip": [
    { x, y },
    { x: x - 12, y },
    { x: x - 24, y: y - 2 },
    { x: x - 36, y: y - 4 },
  ],
  "a scroll whose first pixels go sideways": [
    { x, y },
    { x: x - 2, y },
    { x: x - 20, y: y - 60 },
    { x: x - 40, y: y - 140 },
  ],
  "a slanted scroll": [
    { x, y },
    { x: x - 40, y: y - 36 },
    { x: x - 80, y: y - 72 },
    { x: x - 130, y: y - 117 },
  ],
};

for (const [name, points] of Object.entries(slips)) {
  test(`${name} stays in the same Settings section`, async ({
    page,
    academy,
  }) => {
    await academy.signInAs(await academy.adminSession());
    await openSecurity(page);
    await flick(page, points);
    // Longer than the slide's own movement, so a late change is seen too.
    await page.waitForTimeout(600);
    expect(await openSection(page)).toBe("security");
  });
}

test("a clear sideways swipe opens the next Settings section", async ({
  page,
  academy,
}) => {
  await academy.signInAs(await academy.adminSession());
  await openSecurity(page);
  await flick(
    page,
    [
      { x: 340, y },
      { x: 280, y },
      { x: 200, y: y - 4 },
      { x: 120, y: y - 6 },
    ],
    { everyMove: true },
  );
  await expect.poll(() => openSection(page)).not.toBe("security");
});
