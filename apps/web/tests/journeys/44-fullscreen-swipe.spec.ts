/**
 * Swiping the lesson video up puts it full screen, swiping down brings it
 * back, and every later swipe does the same: the second and third swipe up
 * used to do nothing.
 */
import type { Page } from "@playwright/test";

import { expect, expectVideoToPlay, openLesson, test } from "./support/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const isFullscreen = (page: Page) =>
  page.evaluate(
    () =>
      document.fullscreenElement !== null ||
      document.querySelector("[data-player-page-fullscreen]") !== null,
  );

/** A finger drag with real touch input (pointer events of type "touch"). */
async function swipe(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  end: "touchEnd" | "touchCancel" = "touchEnd",
) {
  const cdp = await page.context().newCDPSession(page);
  const send = (
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    point?: { x: number; y: number },
  ) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: point ? [{ ...point, id: 1 }] : [],
    });
  await send("touchStart", from);
  const steps = 8;
  for (let step = 1; step <= steps; step += 1) {
    await send("touchMove", {
      x: from.x + ((to.x - from.x) * step) / steps,
      y: from.y + ((to.y - from.y) * step) / steps,
    });
    await page.waitForTimeout(16);
  }
  // touchCancel: the system took the finger over at the screen's top edge.
  await send(end);
  await cdp.detach();
}

test("a learner swipes the video up into full screen and down out of it, again and again", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("fullscreen_swipe");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  for (const round of [1, 2, 3, 4]) {
    const player = page.getByRole("region", { name: /^Lesson video player/u });
    const box = await player.boundingBox();
    if (!box) throw new Error("The player has no place on the screen");
    const x = box.x + box.width / 2 - 60;
    // Up, from low in the picture to high in it.
    await swipe(
      page,
      { x, y: box.y + box.height * 0.6 },
      { x, y: box.y + box.height * 0.15 },
    );
    await expect
      .poll(() => isFullscreen(page), { message: `swipe up ${round}` })
      .toBe(true);

    // Down, out again.
    const height = await page.evaluate(() => window.innerHeight);
    await swipe(page, { x, y: height * 0.35 }, { x, y: height * 0.8 });
    await expect
      .poll(() => isFullscreen(page), { message: `swipe down ${round}` })
      .toBe(false);
  }
});

test("a swipe up that the phone's top edge cancels still puts the video full screen, every time", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("fullscreen_swipe_cancel");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  for (const round of [1, 2, 3]) {
    const player = page.getByRole("region", { name: /^Lesson video player/u });
    const box = await player.boundingBox();
    if (!box) throw new Error("The player has no place on the screen");
    const x = box.x + box.width / 2 - 60;
    await swipe(
      page,
      { x, y: box.y + box.height * 0.8 },
      { x, y: box.y + 2 },
      "touchCancel",
    );
    await expect
      .poll(() => isFullscreen(page), {
        message: `cancelled swipe up ${round}`,
      })
      .toBe(true);

    const height = await page.evaluate(() => window.innerHeight);
    await swipe(page, { x, y: height * 0.35 }, { x, y: height * 0.8 });
    await expect
      .poll(() => isFullscreen(page), { message: `swipe down ${round}` })
      .toBe(false);
  }
});
