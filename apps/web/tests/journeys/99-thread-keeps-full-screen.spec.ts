/**
 * On a phone, a discussion dragged to full screen stays that way while the
 * keyboard opens and closes (which makes the page shorter and taller again);
 * one left small stays small, and the next one opened starts small.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, openLesson, test } from "./support/test";

const PHONE = { width: 390, height: 844 };
const WITH_KEYBOARD = { width: 390, height: 500 };
test.use({ viewport: PHONE, hasTouch: true });

const panel = (page: Page) =>
  page.locator('[data-slot="drawer-popup"]', { hasText: "Discussion thread" });

/** Where the panel's top edge has come to rest. */
async function panelTop(page: Page) {
  // Longer than the panel's own movement, so a late change is seen too.
  await page.waitForTimeout(700);
  return Math.round((await panel(page).boundingBox())!.y);
}

/** Drags the bar at the top of the panel up to the top of the screen. */
async function dragToFullScreen(page: Page) {
  const from = (await panelTop(page)) + 12;
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: y === undefined ? [] : [{ x: 195, y, id: 1 }],
    });
  await send("touchStart", from);
  for (let step = 1; step <= 10; step += 1) {
    await send("touchMove", from + ((20 - from) * step) / 10);
    await page.waitForTimeout(16);
  }
  await send("touchEnd");
  await cdp.detach();
}

test("a discussion in full screen stays so when the keyboard opens and closes", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("typist"), course);
  const lessonId = course.lessons[0]!.id;
  const posted = await page.request.post(
    `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
    {
      data: {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: "A question",
      },
    },
  );
  expect(posted.ok(), await posted.text()).toBe(true);
  await openLesson(page, course, 1);
  const openThread = () =>
    page
      .locator("article[data-tap-gesture]", { hasText: "A question" })
      .first()
      .getByRole("button", { name: "Reply", exact: true })
      .first()
      .click();
  const replyBox = page.getByRole("textbox", { name: /^Reply to/u });

  // Left small, it stays small beside the keyboard.
  await openThread();
  await expect(replyBox).toHaveAttribute("contenteditable", "true");
  const small = await panelTop(page);
  expect(small).toBeGreaterThan(100);
  await page.setViewportSize(WITH_KEYBOARD);
  expect(await panelTop(page)).toBeGreaterThan(60);
  await page.setViewportSize(PHONE);
  expect(await panelTop(page)).toBe(small);

  await dragToFullScreen(page);
  expect(await panelTop(page)).toBe(0);
  await replyBox.click();
  await page.setViewportSize(WITH_KEYBOARD);
  expect(await panelTop(page)).toBe(0);
  // The reply box is above the keyboard, and takes what is typed.
  await page.keyboard.type("My answer");
  await expect(replyBox).toContainText("My answer");
  await expect(replyBox).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(PHONE);
  expect(await panelTop(page)).toBe(0);

  await page
    .getByRole("button", { name: "Close discussion thread" })
    .last()
    .click();
  await expect(panel(page)).toHaveCount(0);
  await openThread();
  await expect(panel(page)).toBeVisible();
  expect(await panelTop(page)).toBe(small);
});
