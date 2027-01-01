/**
 * Discussions, Mentions: a reply that mentions the learner is opened in its
 * lesson at that reply, whichever way the lesson is opened.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

/** Posts as whoever is signed in, and gives the new post's id. */
async function post(page: Page, path: string, data: object): Promise<string> {
  const answer = await page.request.post(`${API}${path}`, { data });
  expect(answer.ok(), await answer.text()).toBe(true);
  return ((await answer.json()) as { data: { id: string } }).data.id;
}

test("the row link, Open in course and Copy link go to the reply with the mention", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse({ title: "Mentioned" });
  const lessonId = course.lessons[0]!.id;
  const mentioned = await academy.createLearner("mentioned");
  await academy.giveCourse(mentioned, course);
  await academy.giveCourse(await academy.signedInLearner("writer"), course);
  const threadId = await post(
    page,
    `/courses/${course.id}/lessons/${lessonId}/threads`,
    {
      courseId: course.id,
      lessonId,
      kind: "comment",
      content: "The main comment",
      visibility: "public",
    },
  );
  const reply = (content: string) =>
    post(page, `/threads/${threadId}/replies`, { content });
  await reply("Another reply");
  const replyId = await reply(`Look here @${mentioned.username}`);

  await academy.signInAs(mentioned);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const row = page
    .locator("[data-discussion-workspace-page-feed]")
    .locator("article", { hasText: "Look here" });
  const openMentions = async () => {
    await page.goto("/discussions/mentions");
    await expect(row).toBeVisible({ timeout: 60_000 });
  };
  const choose = async (name: string) => {
    await row
      .getByRole("button", { name: "More actions for discussion" })
      .click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  /** In the lesson, the reply is the one marked, and in view. */
  const atTheReply = async () => {
    await page.waitForURL(/\/learn\//u);
    const marked = page.locator("[data-linked-reply]");
    await expect(marked).toHaveCount(1, { timeout: 30_000 });
    await expect(marked).toContainText("Look here");
    await expect(marked).toBeInViewport();
  };

  await test.step("the row's link", async () => {
    await openMentions();
    await row.getByTitle("Open lesson").click();
    await atTheReply();
  });
  await test.step("Open in course", async () => {
    await openMentions();
    await choose("Open in course");
    await atTheReply();
  });
  await test.step("Copy link", async () => {
    await openMentions();
    await choose("Copy link");
    await expect(page.getByText("Link copied")).toBeVisible();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(new URL(link).searchParams.get("reply")).toBe(replyId);
    await page.goto(link);
    await atTheReply();
  });
});
