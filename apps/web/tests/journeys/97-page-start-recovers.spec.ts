/**
 * A page whose app does not start is loaded again by itself, and says so if
 * that does not help. A page that is only slow is left to start.
 *
 * Only built pages carry the script that watches the start
 * (src/bootstrap/bootWatchdog.ts), and these tests run the development
 * server. So the home page is given that script here, and starts through
 * files named like a build's, which the tests slow down or hold back.
 */
import type { Page } from "@playwright/test";

import { getBootWatchdogScript } from "../../src/bootstrap/bootWatchdog";
import { PORTS, WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const ENTRY_IMPORT = 'import("/src/entry.client.tsx")';

/** The home page as a build starts it. Returns how often it was loaded. */
async function asBuiltPage(page: Page) {
  let loads = 0;
  await page.route(`${WEB_URL}/`, async (route) => {
    loads += 1;
    const response = await route.fetch();
    const html = await response.text();
    expect(html).toContain(ENTRY_IMPORT);
    await route.fulfill({
      response,
      body: html
        .replace(
          /<head[^>]*>/u,
          (head) =>
            `${head}<script>${getBootWatchdogScript(`http://127.0.0.1:${PORTS.api}/v1`)}</script>`,
        )
        .replace(
          ENTRY_IMPORT,
          'import "/assets/manifest.js"; import("/assets/entry.js")',
        ),
    });
  });
  // Asked for by an import statement, like the first file of a build's page.
  await startFile(page, "manifest", "");
  await startFile(
    page,
    "entry",
    'import "/assets/part-1.js"; import "/src/entry.client.tsx";',
  );
  return () => loads;
}

/** One of the page's start files, sent once `ready` is done. */
function startFile(
  page: Page,
  name: string,
  body: string,
  ready: () => Promise<unknown> = async () => {},
) {
  return page.route(`${WEB_URL}/assets/${name}.js`, async (route) => {
    await ready();
    // The page may have been left while its file was held back.
    await route
      .fulfill({ contentType: "text/javascript", body })
      .catch(() => undefined);
  });
}

const notice = (page: Page) =>
  page.getByRole("alert").filter({ hasText: "taking longer than usual" });

/** The app runs: its buttons answer. */
async function expectAppToWork(page: Page) {
  await page
    .getByRole("complementary", { name: "Student navigation" })
    .getByRole("button", { name: /^Login/u })
    .click();
  await page.getByRole("menuitem", { name: "Log in or sign up" }).click();
  await expect(
    page.getByRole("dialog").getByRole("textbox", { name: "Email" }),
  ).toBeVisible();
}

test("a page whose files arrive slowly starts without being loaded again", async ({
  page,
}) => {
  const loads = await asBuiltPage(page);
  // One after the other, 12 s in all.
  for (const part of [1, 2, 3, 4]) {
    await startFile(
      page,
      `part-${part}`,
      part < 4 ? `import "/assets/part-${part + 1}.js";` : "",
      () => new Promise((resolve) => setTimeout(resolve, 3_000)),
    );
  }

  await page.goto("/", { waitUntil: "commit" });

  await page.waitForFunction(() => "__veoAppStarted" in window);
  await expectAppToWork(page);
  expect(loads()).toBe(1);
  await expect(notice(page)).toHaveCount(0);
});

test("a page whose file never arrives is loaded again, then says so until it starts", async ({
  page,
}) => {
  const loads = await asBuiltPage(page);
  let send = () => {};
  const sent = new Promise<void>((resolve) => (send = resolve));
  await startFile(page, "part-1", "", () => sent);
  const reported = page.waitForRequest(/\/diagnostics\/boot-stalls$/u);

  await page.goto("/", { waitUntil: "commit" });

  await reported;
  await expect(notice(page)).toBeVisible({ timeout: 40_000 });
  expect(loads()).toBe(2);

  // The file comes after all: the app starts and the message goes.
  send();
  await expect(notice(page)).toHaveCount(0);
  await expectAppToWork(page);
  expect(loads()).toBe(2);
});

test("a page whose line drops waits for it, then is loaded again", async ({
  page,
  context,
}) => {
  const loads = await asBuiltPage(page);
  let blocked = true;
  await page.route(`${WEB_URL}/assets/part-1.js`, async (route) => {
    // Never answered on the first load.
    if (!blocked) {
      await route.fulfill({ contentType: "text/javascript", body: "" });
    }
  });
  await page.goto("/", { waitUntil: "commit" });
  await page.waitForLoadState("domcontentloaded");

  await context.setOffline(true);
  // Well past the time after which a page online is loaded again.
  await page.waitForTimeout(15_000);
  expect(loads()).toBe(1);

  blocked = false;
  await context.setOffline(false);
  await page.waitForFunction(() => "__veoAppStarted" in window, undefined, {
    timeout: 45_000,
  });
  await expectAppToWork(page);
  expect(loads()).toBe(2);
});

/** The page's file is lost on the way the first `times` it is asked for. */
async function loseFile(page: Page, name: string, times: number) {
  let asked = 0;
  await page.route(`${WEB_URL}/assets/${name}.js`, async (route) => {
    asked += 1;
    if (asked <= times) await route.abort("connectionreset");
    else await route.fallback();
  });
  return () => asked;
}

for (const { name, times } of [
  // Named by the page itself, by the page's import(), and by a file of it.
  { name: "manifest", times: 2 },
  { name: "entry", times: 2 },
  { name: "part-1", times: 1 },
]) {
  test(`a page that loses its ${name} file starts without being loaded again`, async ({
    page,
  }) => {
    const loads = await asBuiltPage(page);
    await startFile(page, "part-1", "");
    const asked = await loseFile(page, name, times);

    await page.goto("/", { waitUntil: "commit" });

    await page.waitForFunction(() => "__veoAppStarted" in window);
    await expectAppToWork(page);
    expect(asked()).toBe(times + 1);
    expect(loads()).toBe(1);
  });
}

test("a page whose file keeps failing in a tab in the background is loaded again once the tab is shown", async ({
  page,
}) => {
  await page.addInitScript(() => {
    // The page loaded again is in the tab now shown.
    let shown = sessionStorage.getItem("test-shown") !== null;
    Object.defineProperty(document, "visibilityState", {
      get: () => (shown ? "visible" : "hidden"),
    });
    window.addEventListener("test-show", () => {
      shown = true;
      sessionStorage.setItem("test-shown", "1");
      document.dispatchEvent(new Event("visibilitychange"));
    });
  });
  const loads = await asBuiltPage(page);
  await startFile(page, "part-1", "");
  const asked = await loseFile(page, "part-1", 3);

  await page.goto("/", { waitUntil: "commit" });

  await expect.poll(asked, { timeout: 60_000 }).toBe(3);
  // Well past the check that comes every half second.
  await page.waitForTimeout(3_000);
  expect(loads()).toBe(1);

  await page.evaluate(() => window.dispatchEvent(new Event("test-show")));
  // Sooner than the wait a page with nothing failed gets (6 s or more).
  await expect.poll(loads, { timeout: 4_000 }).toBe(2);
  await page.waitForFunction(() => "__veoAppStarted" in window);
  await expectAppToWork(page);
  expect(loads()).toBe(2);
  await expect(notice(page)).toHaveCount(0);
});

test("a page whose file keeps failing is loaded again without a wait, once", async ({
  page,
}) => {
  const loads = await asBuiltPage(page);
  const asked = await loseFile(page, "part-1", Infinity);

  await page.goto("/", { waitUntil: "commit" });

  await expect.poll(asked, { timeout: 60_000 }).toBeGreaterThanOrEqual(3);
  await expect.poll(loads, { timeout: 4_000 }).toBe(2);
  await expect(notice(page)).toBeVisible({ timeout: 60_000 });
  expect(loads()).toBe(2);
});
