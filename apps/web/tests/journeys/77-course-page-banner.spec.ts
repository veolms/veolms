/**
 * The course page's banner fills its hero. In a wide window the banner the
 * staff uploaded is as tall as the hero, starts at its top edge, touches its
 * right edge and is whole, in its own proportions (on an edge to edge page
 * it stops above the 1rem strip at the hero's foot). Commit a6f1ca4a3 turned
 * it into a small framed picture, inset from the top and the right;
 * 1aec3adc3 restored it.
 *
 * A deliberate exception, asked for by the owner, to the README's "journeys,
 * not looks" rule: this measures only that the banner fills the hero, not
 * colours or styling.
 *
 * The image pipeline is not running, so the CDN copies of the uploaded
 * pictures are answered here with a 3:1 picture.
 */
import type { APIRequestContext, Locator, Page } from "@playwright/test";

import { CONTROL_URL, PORTS } from "./support/ports";
import {
  Academy,
  expect,
  openCoursePage,
  test,
  type TestCourse,
} from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;
const CDN = `http://127.0.0.1:${PORTS.cdn}`;

const PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="640" ' +
  'viewBox="0 0 1920 640"><rect width="1920" height="640" fill="teal"/></svg>';

/**
 * A published course with a thumbnail and a banner, uploaded and saved by
 * the administrator through the API. `request` is not the page's: the
 * browser stays signed out.
 */
async function courseWithBanner(
  request: APIRequestContext,
  academy: Academy,
  title: string,
) {
  const course = await academy.createCourse({ title, status: "published" });
  const { session } = await academy.adminSession();
  const headers = { cookie: `${session.name}=${session.value}` };

  async function call<T>(
    method: "GET" | "POST" | "PATCH",
    path: string,
    data?: unknown,
  ): Promise<T> {
    const response = await request.fetch(`${API}${path}`, {
      method,
      headers,
      data,
    });
    const body = await response.text();
    expect(response.ok(), `${method} ${path}: ${body}`).toBe(true);
    return (JSON.parse(body) as { data: T }).data;
  }

  async function upload(filename: string) {
    const { uploadUrl, mediaAssetId } = await call<{
      uploadUrl: string;
      mediaAssetId: string;
    }>("POST", "/media/presign", {
      filename,
      contentType: "image/png",
      fileSize: 1000,
      type: "image",
      visibility: "public",
    });
    const stored = await request.post(`${CONTROL_URL}/storage/uploads`, {
      data: { url: uploadUrl },
    });
    expect(stored.ok(), await stored.text()).toBe(true);
    await call("POST", `/media/${mediaAssetId}/upload-complete`);
    return mediaAssetId;
  }

  const thumbnailMediaId = await upload("thumbnail.png");
  const bannerMediaId = await upload("banner.png");
  const editor = `/courses/${course.id}/editor`;
  const before = await call<{ course: { version: number } }>("GET", editor);
  await call("PATCH", `/courses/${course.id}/basics`, {
    thumbnailMediaId,
    bannerMediaId,
    version: before.course.version,
  });
  const saved = await call<{ course: { bannerUrl: string | null } }>(
    "GET",
    editor,
  );
  expect(saved.course.bannerUrl, "the course has its banner").toBeTruthy();
  return { course, bannerUrl: saved.course.bannerUrl! };
}

/** What is wrong with how the banner sits in the hero, in words. */
async function bannerProblems(hero: Locator, banner: Locator) {
  const outer = await hero.boundingBox();
  const inner = await banner.boundingBox();
  if (!outer || !inner) return ["the hero or the banner is not on the page"];
  const own = await banner.evaluate(
    (img: HTMLImageElement) => img.naturalWidth / img.naturalHeight,
  );

  const topGap = inner.y - outer.y;
  const rightGap = outer.x + outer.width - (inner.x + inner.width);
  const bottomGap = outer.y + outer.height - (inner.y + inner.height);
  const shown = inner.width / inner.height;
  const size = (box: { width: number; height: number }) =>
    `${Math.round(box.width)}x${Math.round(box.height)}`;
  const sizes = `(banner ${size(inner)}, hero ${size(outer)})`;

  const problems: string[] = [];
  if (Math.abs(topGap) > 2) {
    problems.push(
      `the banner starts ${topGap.toFixed(1)}px below the hero's top ${sizes}`,
    );
  }
  if (Math.abs(rightGap) > 2) {
    problems.push(
      `the banner ends ${rightGap.toFixed(1)}px short of the hero's right edge ${sizes}`,
    );
  }
  if (bottomGap < -2 || bottomGap > 18) {
    problems.push(
      `the banner ends ${bottomGap.toFixed(1)}px above the hero's bottom ${sizes}`,
    );
  }
  if (!(Math.abs(shown / own - 1) <= 0.01)) {
    problems.push(
      `the banner is cut or stretched: drawn ${shown.toFixed(2)}:1, the picture is ${own.toFixed(2)}:1`,
    );
  }
  return problems;
}

/** Opens the course page and measures the banner at two wide window sizes. */
async function expectBannerToFillHero(
  page: Page,
  course: TestCourse,
  bannerUrl: string,
) {
  await page.context().route(`${CDN}/public/thumbnails/**`, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: PICTURE,
    }),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCoursePage(page, course);
  const hero = page.getByRole("region", { name: course.title }).first();
  const banner = hero.locator(`img[src="${bannerUrl}"]`);

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
  ]) {
    const at = `at ${size.width}x${size.height}`;
    await page.setViewportSize(size);
    await expect(banner, `the banner shows ${at}`).toBeVisible({
      timeout: 90_000,
    });
    await expect
      .poll(
        () => banner.evaluate((img: HTMLImageElement) => img.naturalWidth),
        { message: `the banner's picture loaded ${at}` },
      )
      .toBeGreaterThan(0);
    await expect
      .poll(() => bannerProblems(hero, banner), {
        message: `the banner fills the hero ${at}`,
      })
      .toEqual([]);
  }
}

test("a visitor sees the course banner filling the hero", async ({
  page,
  request,
  academy,
}) => {
  test.setTimeout(240_000);
  const { course, bannerUrl } = await courseWithBanner(
    request,
    academy,
    "Banner journey for a visitor",
  );

  await expectBannerToFillHero(page, course, bannerUrl);
});

test("a learner with the course sees its banner filling the hero", async ({
  page,
  request,
  academy,
}) => {
  test.setTimeout(240_000);
  const { course, bannerUrl } = await courseWithBanner(
    request,
    academy,
    "Banner journey for a learner",
  );
  const learner = await academy.signedInLearner("banner");
  await academy.giveCourse(learner, course);

  await expectBannerToFillHero(page, course, bannerUrl);
});

test("the administrator sees the course banner filling the hero", async ({
  page,
  request,
  academy,
}) => {
  test.setTimeout(240_000);
  const { course, bannerUrl } = await courseWithBanner(
    request,
    academy,
    "Banner journey for the administrator",
  );
  await academy.signInAsAdmin();

  await expectBannerToFillHero(page, course, bannerUrl);
});
