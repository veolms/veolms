/**
 * Spreading two fingers on the lesson video in full screen zooms it to fill
 * the screen. It sometimes did not: the second finger was taken for the start
 * of a swipe out of full screen, and the zoom never saw the pinch.
 */
import type { Page } from "@playwright/test";

import { expect, expectVideoToPlay, openLesson, test } from "./support/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

type Point = { x: number; y: number };

/**
 * One finger down at `land`, which slides a little before the second comes
 * down, as a hand does; each then moves to its own place.
 */
async function pinch(
  page: Page,
  land: Point,
  from: [Point, Point],
  to: [Point, Point],
) {
  const cdp = await page.context().newCDPSession(page);
  const fingers = (at: number) =>
    from.map((start, finger) => ({
      id: finger + 1,
      x: start.x + (to[finger]!.x - start.x) * at,
      y: start.y + (to[finger]!.y - start.y) * at,
    }));
  const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at === undefined ? [] : fingers(at),
    });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ id: 1, ...land }],
  });
  for (let step = 1; step <= 4; step += 1) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        {
          id: 1,
          x: land.x + ((from[0].x - land.x) * step) / 4,
          y: land.y + ((from[0].y - land.y) * step) / 4,
        },
      ],
    });
    await page.waitForTimeout(16);
  }
  await send("touchStart", 0);
  const steps = 8;
  for (let step = 1; step <= steps; step += 1) {
    await send("touchMove", step / steps);
    await page.waitForTimeout(16);
  }
  await send("touchEnd");
  await cdp.detach();
}

test("a learner spreads two fingers up and down on a full screen video and it zooms to fill", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("pinch_to_fill");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  const player = page.getByRole("region", { name: /^Lesson video player/u });
  // The controls hide by themselves: a tap on the picture brings them back.
  const toggle = page.getByRole("button", {
    name: "Toggle fullscreen",
    exact: true,
  });
  await expect(async () => {
    if ((await toggle.count()) === 0) {
      await page
        .getByRole("button", {
          name: "Play or pause video; tap to show controls",
        })
        .tap({ timeout: 1_000 });
    }
    await toggle.tap({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.fullscreenElement !== null ||
          document.querySelector("[data-player-page-fullscreen]") !== null,
      ),
    )
    .toBe(true);

  // Up and down on the picture as it is seen: a phone held upright shows the
  // full screen video turned a quarter.
  const box = await player.boundingBox();
  if (!box) throw new Error("The player has no place on the screen");
  const turned = await player.evaluate((element) =>
    Boolean(element.closest(".video-player-page-fullscreen-turned")),
  );
  const at = (fx: number, fy: number) =>
    turned
      ? { x: box.x + box.width * (1 - fy), y: box.y + box.height * fx }
      : { x: box.x + box.width * fx, y: box.y + box.height * fy };
  await pinch(
    page,
    at(0.44, 0.42),
    [at(0.5, 0.42), at(0.5, 0.58)],
    [at(0.5, 0.15), at(0.5, 0.85)],
  );

  await expect(page.getByText("Zoomed to fill")).toBeVisible();
});
