/**
 * A deploy removes the files an open tab has not loaded yet. A live class
 * has no lesson video to protect it, so a missing file reloaded the page: a
 * person on the call was dropped to the waiting page, and a person who
 * pressed "Watch the class" got a reload instead of the class.
 *
 * The class is not started for real: the stand-in live server has room for
 * two classes in a run, and 29-live-class.spec.ts leaves both of them on.
 * The page is told its class is on instead. The stand-in also takes no
 * calls, so its socket is held open without an answer, which keeps the call
 * screen up while it connects.
 */
import type { Page } from "@playwright/test";

import { WEB_URL } from "./support/ports";
import { expect, test, type Academy } from "./support/test";

type Marked = Window & { sameDocument?: boolean };

const PLAYLIST_URL = "https://class-stream.test/live/index.m3u8";

const markDocument = (page: Page) =>
  page.evaluate(() => {
    (window as Marked).sameDocument = true;
  });

const isSameDocument = (page: Page) =>
  page.evaluate(() => (window as Marked).sameDocument === true);

/**
 * Signs a learner in and opens the page of their class, which the real
 * answers say is on, with a seat on the call or (the call full) watching.
 */
async function openClassThatIsOn(
  page: Page,
  academy: Academy,
  seat: "live" | "viewer",
) {
  const live = await academy.createLiveClass(`release${seat}`);
  await academy.signInAs(live.learner);
  await page.routeWebSocket(/\/rtc\b/u, () => {});
  await page.route(/\/live(?:\/join)?$/u, async (route) => {
    if (route.request().resourceType() === "document") return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: {
        ...body,
        data: {
          ...body.data,
          state: "live",
          seat,
          serverUrl: "wss://live.flow.test",
          token: route.request().method() === "POST" ? "token" : null,
          stream:
            seat === "viewer"
              ? {
                  playlistUrl: PLAYLIST_URL,
                  // Good for an hour, so the player asks for no other.
                  token: "token",
                  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
                }
              : null,
        },
      },
    });
  });
  await page.goto(`/workshops/${live.workshopSlug}/live/${live.sessionId}`);
}

test("a release does not drop someone who is on the call", async ({
  page,
  academy,
}) => {
  await openClassThatIsOn(page, academy, "live");

  await page.getByRole("button", { name: "Join now" }).click();
  const leaveCall = page.getByRole("button", { name: "Leave call" });
  await expect(leaveCall).toBeVisible();

  await markDocument(page);
  // A reload starts at once; none may come.
  const reloaded = page.waitForEvent("load", { timeout: 2_000 }).then(
    () => true,
    () => false,
  );
  await page.evaluate(() => {
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  });

  expect(await reloaded).toBe(false);
  expect(await isSameDocument(page)).toBe(true);
  await expect(leaveCall).toBeVisible();
});

test("someone who only watches still gets the class after a release", async ({
  page,
  academy,
}) => {
  let playlistAsked = 0;
  await page.route(`${PLAYLIST_URL}**`, (route) => {
    playlistAsked += 1;
    return route.fulfill({ status: 404 });
  });
  // The waiting page gets the player ready.
  const playerLoaded = Promise.all(
    [/shaka-player/u, /lessonVideoSource/u].map((file) =>
      page.waitForEvent("requestfinished", {
        predicate: (request) => file.test(request.url()),
        timeout: 30_000,
      }),
    ),
  );
  // Kept quiet if something before it fails.
  playerLoaded.catch(() => undefined);

  await openClassThatIsOn(page, academy, "viewer");
  const watch = page.getByRole("button", { name: "Watch the class" });
  await expect(watch).toBeEnabled();
  await playerLoaded;

  // The release: the player's files are gone.
  await page.route(
    (url) =>
      url.origin === WEB_URL && /shaka|lessonVideoSource/u.test(url.pathname),
    (route) => route.fulfill({ status: 404 }),
  );
  await markDocument(page);
  await watch.click();

  await expect.poll(() => playlistAsked).toBeGreaterThan(0);
  expect(await isSameDocument(page)).toBe(true);
});

test("a class stream that failed leaves no player behind once it is closed", async ({
  page,
  academy,
}) => {
  // Unreadable, so each try of the player fails at once.
  await page.route(`${PLAYLIST_URL}**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/vnd.apple.mpegurl",
      headers: { "access-control-allow-origin": "*" },
      body: "not ready",
    }),
  );
  // Every player listens for the connection coming back until it is gone.
  await page.addInitScript(() => {
    const counted = window as Window & { onlineListeners?: number };
    counted.onlineListeners = 0;
    const { addEventListener, removeEventListener } = window;
    window.addEventListener = (...args: unknown[]) => {
      if (args[0] === "online") counted.onlineListeners! += 1;
      Reflect.apply(addEventListener, window, args);
    };
    window.removeEventListener = (...args: unknown[]) => {
      if (args[0] === "online") counted.onlineListeners! -= 1;
      Reflect.apply(removeEventListener, window, args);
    };
  });
  const listeners = () =>
    page.evaluate(
      () => (window as Window & { onlineListeners?: number }).onlineListeners!,
    );

  await openClassThatIsOn(page, academy, "viewer");
  const watch = page.getByRole("button", { name: "Watch the class" });
  await expect(watch).toBeEnabled();
  const before = await listeners();
  await watch.click();
  await expect(page.getByText("The class stream is starting…")).toBeVisible({
    timeout: 30_000,
  });
  // The stand-in call never answers, so the page goes back to waiting.
  await expect(watch).toBeVisible({ timeout: 45_000 });
  await expect.poll(listeners).toBe(before);
});
