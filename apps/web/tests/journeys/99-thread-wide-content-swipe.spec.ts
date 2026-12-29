/**
 * On a phone, a sideways swipe in an open discussion shows the next one. On
 * code or a table too wide for the screen it scrolls that instead, whichever
 * way it goes; on code that fits it still changes the discussion.
 */
import type { Locator, Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, openLesson, test, type TestCourse } from "./support/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const CELL = "aRatherLongColumnName";
const ROW = (cell: string) => `|${` ${cell} |`.repeat(6)}`;
const WIDE_POST = [
  "Wide post",
  `\`\`\`js\nconst wide = "${"0123456789".repeat(12)}";\n\`\`\``,
  [ROW(CELL), ROW("---"), ROW("cell")].join("\n"),
  "```js\nshort();\n```",
].join("\n\n");

async function postComment(page: Page, course: TestCourse, content: string) {
  const lessonId = course.lessons[0]!.id;
  const reply = await page.request.post(
    `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
    { data: { courseId: course.id, lessonId, kind: "comment", content } },
  );
  expect(reply.ok(), await reply.text()).toBe(true);
}

/** Drags a finger `dx` sideways across the middle of `target`. */
async function swipe(page: Page, target: Locator, dx: number) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const y = box.y + box.height / 2;
  const from = box.x + box.width / 2 - dx / 2;
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: x === undefined ? [] : [{ x, y, id: 1 }],
    });
  await send("touchStart", from);
  for (let step = 1; step <= 10; step += 1) {
    await send("touchMove", from + (dx * step) / 10);
    await page.waitForTimeout(16);
  }
  await send("touchEnd");
  await cdp.detach();
  // Longer than the slide's own movement, so a late change is seen too.
  await page.waitForTimeout(800);
}

test("wide code and tables scroll under the finger; the discussion stays", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("swiper"), course);
  // One on each side of it, whatever the list is sorted by.
  await postComment(page, course, "Plain one");
  await postComment(page, course, WIDE_POST);
  await postComment(page, course, "Plain two");
  await openLesson(page, course, 1);
  await page
    .locator("article[data-tap-gesture]", { hasText: "Wide post" })
    .first()
    .getByRole("button", { name: "Reply", exact: true })
    .first()
    .click();

  const open = page
    .getByRole("region", { name: "Swipe between discussion threads" })
    .locator(".swiper-slide-active");
  await expect(open).toContainText("Wide post");
  const code = open.locator("pre", { hasText: "const wide" });
  const table = open.locator("div:has(> table)");
  const scrolled = (box: Locator) => box.evaluate((node) => node.scrollLeft);

  for (const box of [code, table]) {
    await swipe(page, box, -240);
    await expect(open).toContainText("Wide post");
    expect(await scrolled(box)).toBeGreaterThan(100);
    // Back, and once more with nothing left to scroll, which must not go
    // back a page either (that closes the thread).
    await swipe(page, box, 240);
    await swipe(page, box, 240);
    await expect(open).toContainText("Wide post");
    expect(await scrolled(box)).toBe(0);
  }

  await swipe(page, open.locator("pre", { hasText: "short()" }), -240);
  await expect(open).toContainText("Plain");
});
