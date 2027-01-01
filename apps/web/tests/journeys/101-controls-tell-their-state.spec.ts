/**
 * What a screen reader is told by three controls: the grip under a lesson's
 * video says how tall the video is, the edge of a closed side panel says it
 * is at 0, and the Settings button points at its quick menu only while that
 * menu is there.
 */
import { expect, openLesson, test } from "./support/test";

test("the grip under a lesson's video says how tall it is as the keyboard resizes it", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ pricing: "free" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openLesson(page, course, 1);

  const grip = page.getByRole("separator", { name: "Resize video" });
  await expect(grip).toHaveAttribute("aria-valuenow", "100");
  const height = async () => Number(await grip.getAttribute("aria-valuenow"));

  await expect(async () => {
    await grip.press("ArrowUp");
    expect(await height()).toBeLessThan(90);
  }).toPass();
  await expect(async () => {
    await grip.press("ArrowDown");
    expect(await height()).toBe(100);
  }).toPass();
});

test("the edge of the student panel is at 0 while the panel is closed", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/students");
  const edge = page.getByRole("separator", { name: "Resize student panel" });
  await expect(edge).toHaveAttribute("aria-valuenow", "0");

  await page
    .getByRole("row", { name: /^View profile of/u })
    .first()
    .click({ position: { x: 8, y: 8 } });
  await expect(edge).toHaveAttribute("aria-valuenow", /^[1-9]\d{2}$/u);
});

test("the Settings button points at its quick menu only while the menu is open", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const settings = page.getByRole("link", { name: "Open settings" });
  await expect(settings).toBeVisible();
  await expect(settings).not.toHaveAttribute("aria-controls");

  await expect(async () => {
    await settings.click({ button: "right" });
    await expect(settings).toHaveAttribute("aria-controls", /./u, {
      timeout: 2_000,
    });
  }).toPass();
  const menu = await settings.getAttribute("aria-controls");
  await expect(page.locator(`#${menu}`)).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(settings).not.toHaveAttribute("aria-controls");
});
