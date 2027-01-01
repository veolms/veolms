/**
 * The Edit lesson page when the lesson's video cannot be opened: staff see
 * the whole notice, "Try again" and "Report" included, inside the video box,
 * at laptop width and on a phone.
 */
import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const CDN = `http://127.0.0.1:${PORTS.cdn}`;

for (const size of [
  { name: "a laptop", width: 1440, height: 900, sendsReport: true },
  // The window is made narrower with the settings panel open: the video box
  // beside the panel is then only a little over 100 px tall.
  {
    name: "a laptop window made narrower",
    width: 1440,
    height: 900,
    then: [1024, 768] as const,
  },
  { name: "a phone", width: 390, height: 844 },
]) {
  test(`on ${size.name}, staff see the whole notice for a video that cannot be opened on the Edit lesson page`, async ({
    page,
    context,
    academy,
  }) => {
    test.setTimeout(240_000);
    const course = await academy.createCourse();
    const lesson = course.lessons[0]!;
    await academy.signInAsAdmin();
    await context.route(`${CDN}/videos/${lesson.mediaId}/**`, (route) =>
      route.fulfill({
        // Reachable but not a video playlist: "This video can't be opened".
        status: 200,
        contentType: "application/vnd.apple.mpegurl",
        headers: { "Access-Control-Allow-Origin": "*" },
        body: "not a playlist",
      }),
    );
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto(
      `/courses/${course.id}/edit/lessons/${lesson.id}?part=content`,
    );

    const notice = page
      .getByRole("alert")
      .filter({ hasText: /can.t be opened/iu });
    await expect(notice).toBeVisible({ timeout: 120_000 });
    if (size.then) {
      await page.setViewportSize({ width: size.then[0], height: size.then[1] });
    }
    const tryAgain = notice.getByRole("button", { name: "Try again" });
    const report = notice.getByRole("button", { name: /^Report/u });
    // The person can see each button whole, not only its top few pixels.
    await expect(tryAgain).toBeInViewport({ ratio: 1 });
    await expect(report).toBeInViewport({ ratio: 1 });

    // Try again asks for the video once more (still broken, so the notice
    // comes back).
    const asksAgain = page.waitForRequest((request) =>
      request.url().startsWith(`${CDN}/videos/${lesson.mediaId}/`),
    );
    await tryAgain.click();
    await asksAgain;
    await expect(notice).toBeVisible();

    // Report reaches the team: the button then says it was reported. Only
    // one case presses it: the API allows a person 10 reports an hour.
    if (!size.sendsReport) return;
    await notice.getByRole("button", { name: /^Report/u }).click();
    const sent = notice.getByRole("button", { name: /^Reported/u });
    await expect(sent).toBeVisible();
    await expect(sent).toBeInViewport({ ratio: 1 });
  });
}
