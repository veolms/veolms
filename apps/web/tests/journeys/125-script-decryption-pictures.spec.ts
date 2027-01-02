/**
 * A protected AV1 lesson shows the same pictures whoever unlocks it: the
 * browser itself, or the player's library in script, as it does on Apple's
 * browsers. The library got this wrong for a picture made of several
 * protected parts (patches/shaka-player, #1022), and the decoder then
 * refused the pictures.
 *
 * `locked-av1/`: two seconds of a test pattern, four tiles a picture, once
 * as it is and once locked ("cbcs", 1 block of 10) with the made-up key below.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

import { WEB_URL } from "./support/ports";

const KEY_ID = "96dde621e48da4fa14f3e203509c0062";
const KEY = "b2adb576b49a1443857289a29b1acfc3";
/** In the middle of a picture (24 a second), so no rounding picks the next. */
const TIMES = [0.52, 1.02, 1.52];

const site = `${WEB_URL}/locked-av1-check`;
const library = createRequire(
  path.resolve(import.meta.dirname, "../../../../packages/video-player/x.js"),
).resolve("shaka-player");

const manifest = (clip: "clear" | "locked") =>
  `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:cenc="urn:mpeg:cenc:2013" type="static" mediaPresentationDuration="PT2S" minBufferTime="PT2S" profiles="urn:mpeg:dash:profile:isoff-live:2011"><Period><AdaptationSet mimeType="video/mp4" codecs="av01.0.00M.08" width="320" height="180" frameRate="24">${
    clip === "locked"
      ? `<ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cbcs" cenc:default_KID="${KEY_ID.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/u, "$1-$2-$3-$4-$5")}"/>`
      : ""
  }<SegmentTemplate initialization="${clip}-init.mp4" media="${clip}-$Number$.m4s" startNumber="1" duration="2" timescale="1"/><Representation id="v" bandwidth="250000"/></AdaptationSet></Period></MPD>`;

interface ShakaPlayer {
  attach(video: HTMLVideoElement): Promise<void>;
  configure(config: unknown): void;
  load(address: string): Promise<void>;
}

/** The clip's pictures at `TIMES`, and how often a script unlocked a part. */
async function pictures(
  page: Page,
  clip: "clear" | "locked",
  unlockedBy: "browser" | "script",
) {
  await page.route(`${site}/**`, async (route) => {
    const name = path.basename(new URL(route.request().url()).pathname);
    if (name === "page") {
      await route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><video muted playsinline width="320" height="180"></video><script src="shaka.js"></script>`,
      });
    } else if (name === "shaka.js") {
      await route.fulfill({ contentType: "text/javascript", path: library });
    } else if (name.endsWith(".mpd")) {
      await route.fulfill({
        contentType: "application/dash+xml",
        body: manifest(clip),
      });
    } else {
      await route.fulfill({
        contentType: "video/mp4",
        path: path.join(import.meta.dirname, "locked-av1", name),
      });
    }
  });
  await page.addInitScript((asApple) => {
    const counted = { decrypted: 0 };
    Object.assign(globalThis, { counted });
    const decrypt = crypto.subtle.decrypt;
    crypto.subtle.decrypt = function (...input) {
      counted.decrypted += 1;
      return decrypt.apply(this, input);
    };
    if (!asApple) return;
    // The library unlocks in script where it takes the browser for Apple's.
    for (const [name, value] of [
      ["vendor", "Apple Computer, Inc."],
      ["platform", "MacIntel"],
      ["userAgentData", undefined],
    ] as const) {
      Object.defineProperty(Navigator.prototype, name, {
        get: () => value,
        configurable: true,
      });
    }
  }, unlockedBy === "script");
  await page.goto(`${site}/page`);
  await page.evaluate(
    async ({ address, clearKeys }) => {
      const { shaka } = globalThis as unknown as {
        shaka: {
          Player: new () => ShakaPlayer;
          polyfill: { installAll(): void };
        };
      };
      shaka.polyfill.installAll();
      const player = new shaka.Player();
      await player.attach(document.querySelector("video")!);
      player.configure({ drm: { clearKeys } });
      await player.load(address);
    },
    {
      address: `${site}/clip.mpd`,
      clearKeys: clip === "locked" ? { [KEY_ID]: KEY } : {},
    },
  );

  const video = page.locator("video");
  const shots: Buffer[] = [];
  for (const time of TIMES) {
    await video.evaluate(
      (element: HTMLVideoElement, at) =>
        new Promise<void>((resolve, reject) => {
          const seen = (_now: number, { mediaTime }: { mediaTime: number }) => {
            if (Math.abs(mediaTime - at) < 1 / 24) resolve();
            else element.requestVideoFrameCallback(seen);
          };
          element.requestVideoFrameCallback(seen);
          setTimeout(
            () =>
              reject(
                new Error(
                  `no picture at ${at} s ${element.error?.message ?? ""}`,
                ),
              ),
            15_000,
          );
          element.currentTime = at;
        }),
      time,
    );
    // Of the page: a canvas may not read a protected video.
    shots.push(await video.screenshot());
  }
  const decrypted = await page.evaluate(
    () =>
      (globalThis as unknown as { counted: { decrypted: number } }).counted
        .decrypted,
  );
  return { shots, decrypted };
}

test("a protected AV1 picture is the same, unlocked by the browser or by script", async ({
  context,
}) => {
  const clear = await pictures(await context.newPage(), "clear", "browser");
  // The pattern moves, so a black or standing picture is told apart.
  expect(clear.shots[0]!.equals(clear.shots[1]!)).toBe(false);
  expect(clear.shots[1]!.equals(clear.shots[2]!)).toBe(false);

  const browser = await pictures(await context.newPage(), "locked", "browser");
  const script = await pictures(await context.newPage(), "locked", "script");
  expect(browser.decrypted).toBe(0);
  expect(script.decrypted).toBeGreaterThan(0);

  for (const [index, time] of TIMES.entries()) {
    expect(
      browser.shots[index]!.equals(clear.shots[index]!),
      `unlocked by the browser, ${time} s`,
    ).toBe(true);
    expect(
      script.shots[index]!.equals(clear.shots[index]!),
      `unlocked by script, ${time} s`,
    ).toBe(true);
  }
});
