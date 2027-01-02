/**
 * Without internet the app says so, instead of loading for ever or telling a
 * learner that what could not be loaded does not exist. The browser's own
 * word is not enough: on a Wi-Fi without internet it says online.
 */
import type { Page, Route } from "@playwright/test";
import { PORTS } from "./support/ports";
import {
  expect,
  openCoursePage,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

/** Everything that goes over the internet once the app is open. */
const INTERNET = new RegExp(
  `^http://127\\.0\\.0\\.1:${PORTS.api}/|/robots\\.txt\\?connection`,
);
const OFFLINE = "No internet.";
const WAITING = "No answer yet, still trying";
const NEEDS_INTERNET = "This needs the internet";

const says = (page: Page, text: string) =>
  page.getByRole("status").getByText(text, { exact: true });

/**
 * One course page open, with a link to another course this page never
 * loaded. Going there needs the internet, and no new part of the app.
 */
async function onOneCourseWithAnotherToOpen(page: Page, academy: Academy) {
  const open = await academy.createCourse({ title: "Opened before" });
  const next = await academy.createCourse({ title: "Not opened yet" });
  await openCoursePage(page, open);
  await expect(
    page.getByRole("heading", { name: open.title }).first(),
  ).toBeVisible();
  await page.waitForLoadState("networkidle");
  return next;
}

/** As a link in the app does: no document is loaded. */
const goInApp = (page: Page, course: TestCourse) =>
  page.evaluate((path) => {
    history.pushState({}, "", path);
    dispatchEvent(new PopStateEvent("popstate", { state: {} }));
  }, `/courses/${course.slug}/overview`);

const opened = (page: Page, course: TestCourse) =>
  expect(
    page.getByRole("heading", { name: course.title }).first(),
  ).toBeVisible();

test("no network: the app and the page say so within 2 seconds, and carry on by themselves", async ({
  page,
  context,
  academy,
}) => {
  const next = await onOneCourseWithAnotherToOpen(page, academy);

  await context.setOffline(true);
  await expect(says(page, OFFLINE)).toBeVisible({ timeout: 2_000 });
  await goInApp(page, next);
  await expect(page.getByText(NEEDS_INTERNET)).toBeVisible({ timeout: 2_000 });

  await context.setOffline(false);
  await expect(says(page, "Back online")).toBeVisible();
  await opened(page, next);
  await expect(says(page, "Back online")).toBeHidden();
});

test("online without internet: a learner's courses are not said to be none", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ title: "Mine already" });
  const learner = await academy.signedInLearner();
  await academy.giveCourse(learner, course);
  // The page itself gets through; then the internet behind the Wi-Fi goes.
  const cut = /\/v1\/(?:health|enrollments\/)|\/robots\.txt\?connection/u;
  await page.route(cut, (route) => route.abort("connectionfailed"));

  await page.goto("/courses/enrolled");
  await expect(says(page, OFFLINE)).toBeVisible();
  await expect(page.getByText("Courses couldn’t load")).toBeVisible();
  await expect(page.getByText("You haven't joined a course yet")).toBeHidden();

  await page.unroute(cut);
  await expect(page.getByText("Mine already").first()).toBeVisible();
});

test("online without an answer: said within seconds, then given up on", async ({
  page,
  academy,
}) => {
  const next = await onOneCourseWithAnotherToOpen(page, academy);
  const unanswered: Route[] = [];
  await page.route(INTERNET, (route) => void unanswered.push(route));

  await goInApp(page, next);
  await expect(says(page, WAITING)).toBeVisible({ timeout: 3_000 });
  await expect(says(page, OFFLINE)).toBeVisible();
  await expect(page.getByText(NEEDS_INTERNET)).toBeVisible({ timeout: 3_000 });

  await page.unroute(INTERNET);
  await opened(page, next);
});

test("a very slow connection is not called offline, and the page opens", async ({
  page,
  academy,
}) => {
  const next = await onOneCourseWithAnotherToOpen(page, academy);
  let saidOffline = false;
  await page.exposeFunction("saidOffline", () => {
    saidOffline = true;
  });
  await page.evaluate((offline) => {
    new MutationObserver(() => {
      const bars = [...document.querySelectorAll("[role=status]")];
      if (bars.some((bar) => bar.textContent?.includes(offline))) {
        (window as unknown as { saidOffline: () => void }).saidOffline();
      }
    }).observe(document.body, { childList: true, subtree: true });
  }, OFFLINE);
  await page.route(INTERNET, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    await route.fallback();
  });

  await goInApp(page, next);
  await expect(says(page, WAITING)).toBeVisible({ timeout: 3_000 });
  await opened(page, next);
  expect(saidOffline).toBe(false);
});

const youButton = (page: Page) =>
  page.getByRole("button", { name: /^You: open navigation/u });
const youSheet = (page: Page) =>
  page.getByRole("dialog", { name: "Profile and navigation" });

/** A learner's Home on a phone, settled. */
async function onHomeWithAPhone(page: Page, academy: Academy) {
  await page.setViewportSize({ width: 390, height: 844 });
  await academy.signedInLearner();
  await page.goto("/");
  await expect(youButton(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
}

const NOTIFICATIONS_FILE = /\/src\/notifications\/NotificationsDrawer\./u;

test("notifications never opened before open without internet, fetched once the page was quiet", async ({
  page,
  context,
  academy,
}) => {
  const fetched = page.waitForEvent("requestfinished", {
    predicate: (request) => NOTIFICATIONS_FILE.test(request.url()),
    timeout: 45_000,
  });
  await onHomeWithAPhone(page, academy);
  // With everything that file needs in its turn.
  await page.evaluate((url) => import(url), (await fetched).url());

  await context.setOffline(true);
  await youButton(page).click();
  await youSheet(page)
    .getByRole("link", { name: /^Notifications/u })
    .click();
  await expect(
    page.getByRole("dialog", { name: "Notifications" }),
  ).toBeVisible();
});

test("notifications never opened before say they need the internet, and the page stays", async ({
  page,
  context,
  academy,
}) => {
  const needs = "Notifications need the internet.";
  const bell = youSheet(page).getByRole("link", { name: /^Notifications/u });
  // Left before they could be fetched ahead.
  await page.route(NOTIFICATIONS_FILE, (route) =>
    route.abort("connectionfailed"),
  );
  await onHomeWithAPhone(page, academy);
  await youButton(page).click();
  await expect(bell).toBeVisible();

  await context.setOffline(true);
  await bell.click();
  await expect(says(page, needs)).toBeVisible();
  await expect(youButton(page)).toBeVisible();
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(says(page, needs)).toBeHidden();

  await page.unroute(NOTIFICATIONS_FILE);
  await context.setOffline(false);
  await expect(says(page, "Back online")).toBeVisible();
  await youButton(page).click();
  await bell.click();
  await expect(
    page.getByRole("dialog", { name: "Notifications" }),
  ).toBeVisible();
});

test("the phone's menu, tapped without internet before it was loaded, opens once it is back", async ({
  page,
  academy,
}) => {
  const menuFiles = /\/src\/(?:components\/ui\/drawer|shell\/ProfileMenu)\./u;
  await page.route(menuFiles, (route) => route.abort("connectionfailed"));
  await onHomeWithAPhone(page, academy);
  await page.route(INTERNET, (route) => route.abort("connectionfailed"));

  await youButton(page).click();
  await expect(says(page, "This menu needs the internet.")).toBeVisible();
  await expect(youButton(page)).toBeVisible();

  await page.unroute(INTERNET);
  await page.unroute(menuFiles);
  await youButton(page).click();
  await expect(youSheet(page)).toBeVisible();
});

test("a small menu inside the phone's menu, held without internet, leaves that menu open", async ({
  page,
  context,
  academy,
}) => {
  await onHomeWithAPhone(page, academy);
  await youButton(page).click();
  const settings = youSheet(page).getByRole("button", {
    name: "Open settings",
  });
  await expect(settings).toBeVisible();

  await context.setOffline(true);
  await settings.click({ button: "right" });
  await expect(page.getByText("This menu needs the internet.")).toBeVisible();
  await expect(youSheet(page)).toBeVisible();

  await context.setOffline(false);
  await settings.click({ button: "right" });
  await expect(
    page.getByRole("menuitem", { name: "Appearance" }),
  ).toBeVisible();
});

test("a file that fails just as the internet goes does not reload the page", async ({
  page,
  academy,
}) => {
  await onHomeWithAPhone(page, academy);
  const reloaded = page.waitForEvent("framenavigated", { timeout: 6_000 }).then(
    () => true,
    () => false,
  );
  await page.route(INTERNET, (route) => route.abort("connectionfailed"));
  // What the built app sends itself when a file cannot be loaded.
  await page.evaluate(() => {
    window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  });

  await expect(says(page, OFFLINE)).toBeVisible();
  expect(await reloaded).toBe(false);
});
