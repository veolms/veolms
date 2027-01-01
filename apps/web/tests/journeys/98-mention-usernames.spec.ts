/**
 * "@name" in a lesson's comments for usernames with underscores, dots and
 * hyphens: suggested while typing, and linked whole once posted.
 */
import type { APIRequestContext } from "@playwright/test";

import { API } from "./support/chatFiles";
import {
  expect,
  openLesson,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

/** A learner with this username (set in their settings) who has the course. */
async function memberNamed(
  academy: Academy,
  request: APIRequestContext,
  course: TestCourse,
  username: string,
) {
  const learner = await academy.signedInLearner("named");
  await academy.giveCourse(learner, course);
  const reply = await request.patch(`${API}/auth/me`, { data: { username } });
  expect(reply.ok(), await reply.text()).toBe(true);
}

test("a name with a dot, a hyphen or underscores is suggested and linked whole", async ({
  page,
  academy,
}) => {
  const id = Date.now().toString(36);
  const dotted = `dot.ted-${id}`;
  const scored = `under_sco_${id}`;
  const start = "dot.ted";
  const course = await academy.createCourse();
  await memberNamed(academy, page.request, course, dotted);
  await memberNamed(academy, page.request, course, scored);
  await academy.giveCourse(await academy.signedInLearner("writer"), course);
  await openLesson(page, course, 1);

  await page.getByRole("button", { name: "Open discussion composer" }).click();
  const box = page.getByRole("textbox", { name: "Write a comment" });
  await box.click();
  await page.keyboard.type(`Ask @${start}-`);
  await page.keyboard.type(id.slice(0, 4));
  await page
    .getByRole("option")
    .filter({ hasText: `@${dotted}` })
    .click({ timeout: 15_000 });
  await expect(box).toContainText(`Ask @${dotted}`);
  await page.keyboard.type(`or @${dotted}. Or @${scored}, not @no.body`);

  // Folded away, the box still shows the names as they were written.
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  await expect(page.getByText(`Or @${scored}, not`)).toBeVisible();
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  await page.locator("[data-comment-post-button] button").first().click();

  const comment = page
    .locator("article[data-tap-gesture]", { hasText: "Ask" })
    .first();
  await expect(comment.locator("[data-mention]")).toHaveText([
    `@${dotted}`,
    `@${dotted}`,
    `@${scored}`,
  ]);
  await expect(comment).toContainText(
    `Ask @${dotted} or @${dotted}. Or @${scored}, not @no.body`,
  );
});
