import type { Page } from "@playwright/test";

import {
  expect,
  expectVideoToPlay,
  openLesson,
  pauseVideo,
  test,
} from "./support/test";

/** Sends a smooth multi-step real touch swipe through Chromium CDP. */
async function touchSwipe(
  page: Page,
  start: { x: number; y: number },
  end: { x: number; y: number },
  steps = 10,
) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: start.x, y: start.y, id: 1 }],
  });
  for (let i = 1; i <= steps; i += 1) {
    const progress = i / steps;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        {
          x: start.x + (end.x - start.x) * progress,
          y: start.y + (end.y - start.y) * progress,
          id: 1,
        },
      ],
    });
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await cdp.detach();
}

test("holds Screen Wake Lock while lesson video plays and releases on pause", async ({
  page,
  academy,
}) => {
  await page.addInitScript(() => {
    const sentinels: { released: boolean }[] = [];
    (window as unknown as { __wakeLockLog: unknown }).__wakeLockLog = {
      requests: 0,
      releases: 0,
      sentinels,
      active: () => sentinels.filter((s) => !s.released).length,
    };
    const log = (
      window as unknown as {
        __wakeLockLog: {
          requests: number;
          releases: number;
          sentinels: { released: boolean }[];
        };
      }
    ).__wakeLockLog;

    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: async (type: string) => {
          if (type !== "screen")
            throw new Error(`Unexpected wakeLock type: ${type}`);
          log.requests += 1;
          const record = { released: false };
          log.sentinels.push(record);
          return {
            get released() {
              return record.released;
            },
            type: "screen",
            release: async () => {
              if (!record.released) {
                record.released = true;
                log.releases += 1;
              }
            },
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
          };
        },
      },
    });
  });

  const course = await academy.createCourse({ title: "Wake lock check" });
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = (
          window as unknown as {
            __wakeLockLog?: { requests: number; active: () => number };
          }
        ).__wakeLockLog;
        return w ? { requests: w.requests, active: w.active() } : null;
      }),
    )
    .toEqual({ requests: 1, active: 1 });

  await pauseVideo(page);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = (
          window as unknown as {
            __wakeLockLog?: { releases: number; active: () => number };
          }
        ).__wakeLockLog;
        return w ? { releases: w.releases, active: w.active() } : null;
      }),
    )
    .toEqual({ releases: 1, active: 0 });

  // Resume playback: wake lock should be re-acquired automatically.
  await page
    .getByRole("button", { name: "Play or pause video; tap to show controls" })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = (
          window as unknown as {
            __wakeLockLog?: { requests: number; active: () => number };
          }
        ).__wakeLockLog;
        return w ? { requests: w.requests, active: w.active() } : null;
      }),
    )
    .toEqual({ requests: 2, active: 1 });
});

test.describe("fullscreen touch swipe adjustments on phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("left swipes adjust brightness, right swipes adjust volume, center swipe exits fullscreen", async ({
    page,
    academy,
  }) => {
    const course = await academy.createCourse({ title: "Swipe gestures" });
    await openLesson(page, course, 1);
    await expectVideoToPlay(page);

    // On a phone the lower controls sit beside the player's region, not in it.
    // Also found while the controls are hidden, as they are during a swipe.
    const toggleFs = page.getByRole("button", {
      name: "Toggle fullscreen",
      exact: true,
      includeHidden: true,
    });
    // The controls hide by themselves: a tap on the picture brings them back.
    const shownToggleFs = page.getByRole("button", {
      name: "Toggle fullscreen",
      exact: true,
    });
    await expect(async () => {
      if ((await shownToggleFs.count()) === 0) {
        await page
          .getByRole("button", {
            name: "Play or pause video; tap to show controls",
          })
          .tap({ timeout: 1_000 });
      }
      await shownToggleFs.tap({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await expect(toggleFs).toHaveAttribute("aria-pressed", "true");

    /**
     * Converts player-relative normalized fractions (`fx` in 0..1 across width,
     * `fy` in 0..1 across height) to viewport client coordinates, accounting for
     * sideways rotated `pageFullscreen`.
     */
    const playerFractionToClient = async (fx: number, fy: number) =>
      page.evaluate(
        ({ fx, fy }) => {
          const root = document.querySelector<HTMLElement>(
            "[data-video-player-root]",
          );
          if (!root) throw new Error("Player root missing");
          const turned = Boolean(
            root.closest(".video-player-page-fullscreen-turned"),
          );
          const rect = root.getBoundingClientRect();
          if (!turned) {
            return {
              x: rect.left + rect.width * fx,
              y: rect.top + rect.height * fy,
            };
          }
          // In `.video-player-page-fullscreen-turned` (rotate(90deg)), player X maps
          // along viewport Y (top->bottom) and player Y maps along viewport X (right->left).
          return {
            x: rect.left + rect.width * (1 - fy),
            y: rect.top + rect.height * fx,
          };
        },
        { fx, fy },
      );

    // 1. Left 30% swipe down decreases brightness and shows the black scrim.
    // The level goes away when the finger lifts, so it is looked for during
    // the swipe.
    const dimFrom = await playerFractionToClient(0.15, 0.25);
    const dimTo = await playerFractionToClient(0.15, 0.65);
    await Promise.all([
      page.getByRole("status", { name: /^Brightness \d+%$/u }).waitFor(),
      touchSwipe(page, dimFrom, dimTo),
    ]);
    const scrim = page.locator("[data-player-brightness-overlay]");
    await expect(scrim).toBeVisible();
    const dimmedOpacity = await scrim.evaluate((el) =>
      Number(getComputedStyle(el).opacity),
    );
    expect(dimmedOpacity).toBeGreaterThan(0.1);

    // Left 30% swipe up restores full brightness and removes the scrim.
    await touchSwipe(
      page,
      await playerFractionToClient(0.15, 0.7),
      await playerFractionToClient(0.15, 0.15),
    );
    await expect(scrim).toHaveCount(0);

    // 2. Right 30% swipe down lowers <video>.volume.
    const initialVol = await page.evaluate(
      () =>
        document.querySelector<HTMLVideoElement>(
          "[data-video-player-root] video",
        )?.volume ?? 1,
    );
    expect(initialVol).toBe(1);

    const quietFrom = await playerFractionToClient(0.85, 0.25);
    const quietTo = await playerFractionToClient(0.85, 0.6);
    await Promise.all([
      page.getByRole("status", { name: /^Volume \d+%$/u }).waitFor(),
      touchSwipe(page, quietFrom, quietTo),
    ]);
    const loweredVol = await page.evaluate(
      () =>
        document.querySelector<HTMLVideoElement>(
          "[data-video-player-root] video",
        )?.volume ?? 1,
    );
    expect(loweredVol).toBeLessThan(initialVol);

    // Right 30% swipe up brings volume back up.
    await touchSwipe(
      page,
      await playerFractionToClient(0.85, 0.65),
      await playerFractionToClient(0.85, 0.2),
    );
    const raisedVol = await page.evaluate(
      () =>
        document.querySelector<HTMLVideoElement>(
          "[data-video-player-root] video",
        )?.volume ?? 0,
    );
    expect(raisedVol).toBeGreaterThan(loweredVol);

    // 3. Center band downward swipe still exits fullscreen cleanly.
    await touchSwipe(
      page,
      await playerFractionToClient(0.5, 0.25),
      await playerFractionToClient(0.5, 0.8),
    );
    await expect(toggleFs).toHaveAttribute("aria-pressed", "false");
  });
});
