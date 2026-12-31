/**
 * Words written in a reply are not lost by a key or a slow connection:
 * Escape closes the name list before the edit, an edit with changes asks
 * before it is dropped, and words written while a reply is being sent stay
 * in the box.
 */
import type { Locator, Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, openLesson, test, type Academy } from "./support/test";

async function post(page: Page, path: string, data: object): Promise<string> {
  const answer = await page.request.post(`${API}${path}`, { data });
  expect(answer.ok(), await answer.text()).toBe(true);
  return ((await answer.json()) as { data: { id: string } }).data.id;
}

/** A learner's comment with their own reply, and a classmate to mention. */
async function commentWithReply(page: Page, academy: Academy) {
  const course = await academy.createCourse({ title: "Kept words" });
  const classmate = await academy.createLearner("classmate");
  await academy.giveCourse(classmate, course);
  await academy.giveCourse(await academy.signedInLearner("writer"), course);
  const lessonId = course.lessons[0]!.id;
  const threadId = await post(
    page,
    `/courses/${course.id}/lessons/${lessonId}/threads`,
    {
      courseId: course.id,
      lessonId,
      kind: "comment",
      content: "A question",
      visibility: "public",
    },
  );
  await post(page, `/threads/${threadId}/replies`, { content: "My answer" });
  return { course, classmate, threadId };
}

const question = (page: Page) =>
  page.getByRole("dialog", { name: "Discard your unsaved changes?" });

async function typeAtEnd(page: Page, box: Locator, text: string) {
  await box.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(text);
}

/** Escape with changes asks; "Cancel" keeps them and "Discard" drops them. */
async function escapeAsksFirst(page: Page, box: Locator, words: string) {
  await box.press("Escape");
  await expect(question(page)).toBeVisible();
  await question(page).getByRole("button", { name: "Cancel" }).click();
  await expect(question(page)).toHaveCount(0);
  await expect(box).toContainText(words);

  await box.press("Escape");
  await question(page).getByRole("button", { name: "Discard" }).click();
  await expect(box).toHaveCount(0);
}

for (const place of ["the list", "its thread"] as const) {
  test(`Escape in a reply's edit in ${place} closes the name list, then asks`, async ({
    page,
    academy,
  }) => {
    const { course, classmate } = await commentWithReply(page, academy);
    await openLesson(page, course, 1);
    const comment = page
      .locator("article[data-tap-gesture]", { hasText: "A question" })
      .first();
    let reply: Locator;
    if (place === "the list") {
      await comment.getByRole("button", { name: "View 1 reply" }).click();
      reply = page
        .locator('article[id^="discussion-entry-"]', { hasText: "My answer" })
        .last();
    } else {
      await comment
        .getByRole("button", { name: "Reply", exact: true })
        .first()
        .click();
      // "Reply" puts the cursor in the panel's reply box once it has loaded.
      const replyBox = page.getByRole("textbox", { name: /^Reply to/u });
      await expect(replyBox).toHaveAttribute("contenteditable", "true");
      await expect(replyBox).toBeFocused();
      reply = page.locator("[data-thread-reply-entry]").first();
    }
    const box = page.getByRole("textbox", { name: /^Edit reply by/u });
    const edit = async () => {
      // The menu closes when the page moves under it: then it is opened again.
      await expect(async () => {
        await reply
          .getByRole("button", { name: /^More actions for/u })
          .click({ timeout: 3_000 });
        await page
          .getByRole("menuitem", { name: "Edit" })
          .click({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });
      await expect(box).toBeFocused();
    };

    // Nothing changed: it just closes.
    await edit();
    await box.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(question(page)).toHaveCount(0);

    await edit();
    await typeAtEnd(page, box, ` changed @${classmate.username.slice(0, 12)}`);
    const names = page.getByRole("option");
    await expect(names.first()).toBeVisible({ timeout: 15_000 });
    await box.press("Escape");
    await expect(names).toHaveCount(0);
    await expect(question(page)).toHaveCount(0);
    await expect(box).toContainText("My answer changed @");

    await escapeAsksFirst(page, box, "My answer changed @");
    await expect(reply).toContainText("My answer");
    await expect(reply).not.toContainText("changed");
  });
}

test("Escape in an edit on the Discussions page asks before the changes go", async ({
  page,
  academy,
}) => {
  await commentWithReply(page, academy);
  await page.goto("/discussions/all");
  await page.getByText("A question").first().click({ timeout: 60_000 });
  for (const [menu, label] of [
    [/^More actions for (?!discussion)/u, "Edit reply"],
    [/^More actions for discussion$/u, "Edit comment"],
  ] as const) {
    await page.getByRole("button", { name: menu }).last().click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    const box = page.getByRole("textbox", { name: label });
    await typeAtEnd(page, box, " changed");
    await escapeAsksFirst(page, box, "changed");
  }
});

test("words written while a reply is being sent stay in the box", async ({
  page,
  academy,
}) => {
  const { threadId } = await commentWithReply(page, academy);
  let arrive = () => {};
  await page.route(`**/threads/${threadId}/replies`, async (route) => {
    if (route.request().method() === "POST")
      await new Promise<void>((resolve) => (arrive = resolve));
    await route.fallback();
  });
  await page.goto("/discussions/all");
  await page.getByText("A question").first().click({ timeout: 60_000 });
  const box = page.getByRole("textbox", { name: /^Reply to/u });
  // Not the plain field that stands in until the editor has loaded.
  await box.click();
  await expect(box).toHaveAttribute("contenteditable", "true");
  const send = async (words: string) => {
    await box.click();
    await page.keyboard.type(words);
    const sent = page.waitForRequest(
      (request) =>
        request.method() === "POST" && request.url().endsWith("/replies"),
    );
    await page.getByRole("button", { name: "Post reply" }).click();
    return (await sent).postDataJSON().content as string;
  };
  const replies = page.getByRole("region", { name: "Replies" });

  // Written on after it: only the new words are left to send.
  expect(await send("First words")).toBe("First words");
  await typeAtEnd(page, box, " and some more");
  arrive();
  await expect(replies).toContainText("First words");
  await expect(box).toHaveText("and some more");
  await page.keyboard.type(" still");
  await expect(box).toHaveText("and some more still");

  // Kept for the tab as well.
  await page.reload();
  await expect(box).toHaveText("and some more still", { timeout: 60_000 });

  // Replaced by other words: those stay whole.
  await page.getByRole("button", { name: "Post reply" }).click();
  await box.click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("Something else");
  arrive();
  await expect(replies).toContainText("and some more still");
  await expect(box).toHaveText("Something else");

  // Nothing written meanwhile: the box is empty for the next one.
  await page.getByRole("button", { name: "Post reply" }).click();
  await page.waitForTimeout(300);
  arrive();
  await expect(replies).toContainText("Something else");
  await expect(box).not.toContainText("Something else");
});
