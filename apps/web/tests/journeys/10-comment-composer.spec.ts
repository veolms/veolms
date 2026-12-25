/**
 * The comment box under a lesson: Enter posts a public comment straight
 * away, Shift+Enter adds a new line, and the arrow beside Post picks what is
 * posted (Q&A, note) and who sees it; the button says what it will do.
 */
import type { BrowserContext, Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import {
  expect,
  lessonInList,
  openLesson,
  test,
  type Academy,
  type TestCourse,
  type TestLearner,
} from "./support/test";

/** Saves a picture of the page when SUPPORT_SCREENSHOTS names a folder. */
async function snap(page: Page, name: string) {
  const folder = process.env.SUPPORT_SCREENSHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
}

test("Enter posts a comment, Shift+Enter adds a line, and the options change what is posted", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ title: "Composer course" });
  const learner = await academy.signedInLearner("composer");
  await academy.giveCourse(learner, course);

  await openLesson(page, course, 1);
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  const editor = page.getByRole("textbox", { name: "Write a comment" });
  await expect(editor).toBeVisible();

  // Nothing written: Post is off.
  const post = page.locator("[data-comment-post-button] button").first();
  await expect(post).toBeDisabled();
  await expect(post).toContainText("Comment");
  await snap(page, "composer-empty");

  await editor.click();
  await page.keyboard.type("First line");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("second line");
  await expect(post).toBeEnabled();
  await snap(page, "composer-typing");
  await page.keyboard.press("Enter");

  // Posted as a public comment, both lines kept.
  const posted = page.getByText("second line").first();
  await expect(posted).toBeVisible();
  await expect(page.getByText("First line").first()).toBeVisible();

  // Q&A from the options: the button says so, and Enter posts it.
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  await page.getByRole("button", { name: "Post options" }).click();
  await snap(page, "composer-menu");
  await page.getByRole("radio", { name: /Q&A/u }).click();
  await expect(post).toContainText("Post Q&A");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("radio", { name: /Q&A/u })).toHaveCount(0);

  const questionEditor = page.getByRole("textbox", { name: "Write a Q&A" });
  await questionEditor.click();
  await page.keyboard.type("How do I shorten the prompt?");
  await snap(page, "composer-qa");
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("How do I shorten the prompt?").first(),
  ).toBeVisible();
});

test("a learner can reply to a discussion on a phone, and an unsaved change to it is kept", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Mobile discussion course",
  });
  const learner = await academy.signedInLearner("mobile_reply");
  await academy.giveCourse(learner, course);

  await openLesson(page, course, 1);
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  await page
    .getByRole("textbox", { name: "Write a comment" })
    .fill("A question from my phone");
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("A question from my phone").first(),
  ).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/discussions/all");
  await page.getByText("A question from my phone").first().click();
  const reply = page.getByRole("textbox", { name: /Reply to/u });
  // The reply box opens its editor when tapped; type once it has.
  await reply.click();
  await expect(reply).toHaveAttribute("contenteditable", "true");
  await page.keyboard.type("A reply from my phone");
  await page.getByRole("button", { name: "Post reply" }).click();
  await expect(page.getByText("A reply from my phone")).toBeVisible();

  // An edit left without saving is still there on coming back.
  await page
    .getByRole("button", { name: /^More actions for (?!discussion)/u })
    .click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const edit = page.getByRole("textbox", { name: "Edit reply" });
  await edit.click();
  await page.keyboard.press("End");
  await page.keyboard.type(", changed");
  await page.goBack();
  await expect(edit).toHaveCount(0);
  await page.getByText("A question from my phone").first().click();
  await expect(edit).toContainText("A reply from my phone, changed");
  await page.goto("/courses");
  await page.goto("/discussions/all");
  await page.getByText("A question from my phone").first().click();
  await expect(edit).toContainText("A reply from my phone, changed");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).toHaveCount(0);
  await expect(page.getByText("A reply from my phone, changed")).toBeVisible();
});

/** Posts a comment under lesson 1 as the learner signed in in this browser. */
async function postComment(page: Page, course: TestCourse, content: string) {
  const courseId = course.id;
  const lessonId = course.lessons[0]!.id;
  const reply = await page.request.post(
    `${API}/courses/${courseId}/lessons/${lessonId}/threads`,
    {
      data: {
        courseId,
        lessonId,
        kind: "comment",
        content,
        visibility: "public",
      },
    },
  );
  expect(reply.ok(), await reply.text()).toBe(true);
}

const commentWith = (page: Page, text: string) =>
  page.locator("article[data-tap-gesture]", { hasText: text }).first();

async function editComment(page: Page, text: string) {
  // The menu closes when the page moves under it, as it does while the lesson
  // or the editor settles: then it is opened again.
  await expect(async () => {
    await commentWith(page, text)
      .getByRole("button", { name: /^More actions for/u })
      .click({ timeout: 3_000 });
    await page
      .getByRole("menuitem", { name: "Edit" })
      .click({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

const editBox = (page: Page) =>
  page.getByRole("textbox", { name: "Edit comment" });
const saveEdit = (page: Page) =>
  page.locator("[data-comment-post-button] button").first().click();

async function typeAtEnd(page: Page, text: string) {
  await editBox(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(text);
}

/** Holds the requests that match until `refuse` is called. */
async function holdRequests(page: Page, method: string, url: RegExp) {
  let refuse!: () => void;
  const refused = new Promise<void>((resolve) => (refuse = resolve));
  let asked = 0;
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    asked += 1;
    await refused;
    return route.abort();
  });
  return { refuse, asked: () => asked };
}

type Marked = Window & { sameDocument?: boolean };
const markDocument = (page: Page) =>
  page.evaluate(() => void ((window as Marked).sameDocument = true));
const isSameDocument = (page: Page) =>
  page.evaluate(() => (window as Marked).sameDocument === true);

/** Signs in through the pop-up over the lesson, without leaving the page. */
async function signInOverLesson(
  page: Page,
  academy: Academy,
  learner: TestLearner,
) {
  await page
    .getByRole("button", { name: "Log in to join the discussion" })
    .click();
  const signIn = page.getByRole("dialog");
  await signIn.getByRole("textbox", { name: "Email" }).fill(learner.email);
  await signIn.getByRole("button", { name: "Continue with email" }).click();
  await expect(
    signIn.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await signIn
    .getByRole("textbox", { name: "Verification code" })
    .fill(await academy.emailedCode(learner.email));
  await expect(signIn).toBeHidden();
}

test("an edit kept through a reload is saved when its comment is further down the list", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("far_edit");
  await academy.giveCourse(learner, course);
  for (const place of ["First", "Second", "Third", "Last"])
    await postComment(page, course, `${place} comment`);

  await openLesson(page, course, 1);
  await editComment(page, "Last comment");
  await typeAtEnd(page, ", corrected");

  // Opened again, the list has only its first page (made short here).
  await page.route(/\/lessons\/[^/]+\/discussions\?/u, (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("cursor")) return;
    url.searchParams.set("limit", "2");
    return route.continue({ url: url.href });
  });
  await page.reload();
  await expect(editBox(page)).toContainText("Last comment, corrected");
  await expect(commentWith(page, "First comment")).toBeVisible();
  await expect(commentWith(page, "Last comment")).toHaveCount(0);

  const saved = page.waitForResponse(
    (reply) => reply.request().method() === "PATCH",
  );
  await saveEdit(page);
  expect((await saved).ok()).toBe(true);
  await expect(editBox(page)).toHaveCount(0);
});

test("an edit refused after coming back to the lesson is in the editor again, and opening another edit does not lose it", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("late_edit");
  await academy.giveCourse(learner, course);
  await postComment(page, course, "First comment");
  await postComment(page, course, "Second comment");

  await openLesson(page, course, 1);
  let held = await holdRequests(page, "PATCH", /\/v1\/threads\//u);
  await editComment(page, "First comment");
  await typeAtEnd(page, ", corrected");
  await saveEdit(page);
  await expect.poll(held.asked).toBe(1);

  await lessonInList(page, 2).click();
  await expect(page.getByText("Second comment")).toHaveCount(0);
  await lessonInList(page, 1).click();
  await expect(commentWith(page, "Second comment")).toBeVisible();
  held.refuse();
  await expect(editBox(page)).toContainText("First comment, corrected");

  // Another comment's edit takes the editor: the first one waits for its turn.
  await editComment(page, "Second comment");
  await expect(editBox(page)).toContainText("Second comment");
  await page.unroute(/\/v1\/threads\//u);
  held = await holdRequests(page, "PATCH", /\/v1\/threads\//u);
  await editComment(page, "First comment");
  await expect(editBox(page)).toContainText("First comment, corrected");

  // Refused while the other comment is being edited: neither is lost.
  await saveEdit(page);
  await expect.poll(held.asked).toBe(1);
  await editComment(page, "Second comment");
  await typeAtEnd(page, ", also");
  held.refuse();
  await expect(
    page.getByText("Failed to update discussion entry. Please try again."),
  ).toBeVisible();
  await expect(editBox(page)).toContainText("Second comment, also");
  await editComment(page, "First comment");
  await expect(editBox(page)).toContainText("First comment, corrected");
  await editComment(page, "Second comment");
  await expect(editBox(page)).toContainText("Second comment, also");
});

test("an edit refused after another learner signed in over the lesson is kept for its own learner only", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse();
  const second = await academy.createLearner("second_writer");
  await academy.giveCourse(second, course);
  const first = await academy.signedInLearner("first_writer");
  await academy.giveCourse(first, course);
  await postComment(page, course, "Written by the first");

  await openLesson(page, course, 1);
  const held = await holdRequests(page, "PATCH", /\/v1\/threads\//u);
  await editComment(page, "Written by the first");
  await typeAtEnd(page, ", private words");
  await saveEdit(page);
  await expect.poll(held.asked).toBe(1);

  // The session ends while the edit is on its way; the lesson stays open.
  await markDocument(page);
  await context.clearCookies();
  await commentWith(page, "Written by the first")
    .locator("[data-comment-like]")
    .first()
    .click();
  await signInOverLesson(page, academy, second);
  await expect(
    page.getByRole("button", { name: "Open discussion composer" }),
  ).toBeVisible();
  held.refuse();
  await expect(
    page.getByText("Failed to update discussion entry. Please try again."),
  ).toBeVisible();
  expect(await isSameDocument(page)).toBe(true);
  await expect(editBox(page)).toHaveCount(0);
  await expect(page.getByText("private words")).toHaveCount(0);

  await context.clearCookies();
  await academy.signInAs(first);
  await openLesson(page, course, 1);
  await expect(editBox(page)).toContainText(
    "Written by the first, private words",
  );
});

const replyBox = (page: Page) =>
  page.getByRole("textbox", { name: /^Reply to/u });

async function openThread(page: Page, text: string) {
  await commentWith(page, text)
    .getByRole("button", { name: "Reply", exact: true })
    .first()
    .click();
  await expect(replyBox(page)).toHaveAttribute("contenteditable", "true");
}

const closeThread = async (page: Page) => {
  await page
    .getByRole("button", { name: "Close discussion thread" })
    .last()
    .click();
  await expect(replyBox(page)).toHaveCount(0);
};

test("a refused reply is in its box again when the panel was closed before its comment was posted", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("early_reply");
  await academy.giveCourse(learner, course);

  await openLesson(page, course, 1);
  // The comment is posted only when the test lets it.
  let letCommentGo!: () => void;
  const commentGoes = new Promise<void>((resolve) => (letCommentGo = resolve));
  await page.route(/\/lessons\/[^/]+\/threads$/u, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await commentGoes;
    return route.continue();
  });
  const held = await holdRequests(
    page,
    "POST",
    /\/v1\/threads\/[^/]+\/replies$/u,
  );
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  await page.getByRole("textbox", { name: "Write a comment" }).click();
  await page.keyboard.type("Still on its way");
  await page.keyboard.press("Enter");

  await openThread(page, "Still on its way");
  await replyBox(page).click();
  await page.keyboard.type("My own reply");
  await page.getByRole("button", { name: "Post reply" }).click();
  await closeThread(page);
  letCommentGo();
  await expect.poll(held.asked).toBe(1);

  // Refused with the box closed, then once more with it open and empty.
  held.refuse();
  await expect(
    page.getByText("Couldn't post your reply. Please try again."),
  ).toBeVisible();
  await openThread(page, "Still on its way");
  await expect(replyBox(page)).toContainText("My own reply");
});

test("a reply refused because the session ended is there after signing in again", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("expired_reply");
  await academy.giveCourse(learner, course);
  await postComment(page, course, "Answer me later");

  await openLesson(page, course, 1);
  await openThread(page, "Answer me later");
  await replyBox(page).click();
  await page.keyboard.type("Typed before the session ended");
  await page.route(/\/replies$/u, async (route) => {
    if (route.request().method() === "POST") await context.clearCookies();
    const { cookie: _cookie, ...headers } = route.request().headers();
    return route.continue({ headers });
  });
  const refused = page.waitForResponse(
    (reply) =>
      reply.request().method() === "POST" && /\/replies$/u.test(reply.url()),
  );
  await page.getByRole("button", { name: "Post reply" }).click();
  expect((await refused).status()).toBe(401);
  await expect(
    page
      .getByRole("complementary", { name: "Student navigation" })
      .getByRole("button", { name: /^Login/u }),
  ).toBeVisible();

  await academy.signInAs(learner);
  await openLesson(page, course, 1);
  await openThread(page, "Answer me later");
  await expect(replyBox(page)).toContainText("Typed before the session ended");
});

/** The new comment's box, opened: what is written there waits in it. */
async function openNewComment(page: Page) {
  await page
    .getByRole("button", { name: "Open discussion composer" })
    .click({ timeout: 30_000 });
  await expect(newComment(page)).toHaveAttribute("contenteditable", "true");
}
const newComment = (page: Page) =>
  page.getByRole("textbox", { name: "Write a comment" });

/** The session ends on the server, and the open lesson finds out. */
async function endSession(page: Page, context: BrowserContext) {
  await context.clearCookies();
  // The first press may only put the open comment box away.
  await expect(async () => {
    await commentWith(page, "Already posted")
      .locator("[data-comment-like]")
      .first()
      .click({ timeout: 3_000 });
    await expect(
      page.getByRole("button", { name: "Log in to join the discussion" }),
    ).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
}

test("a comment not posted yet is shown only to the learner who wrote it, on a shared tab", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse();
  const second = await academy.createLearner("draft_reader");
  await academy.giveCourse(second, course);
  const first = await academy.signedInLearner("draft_writer");
  await academy.giveCourse(first, course);
  await postComment(page, course, "Already posted");

  await openLesson(page, course, 1);
  await openNewComment(page);
  await newComment(page).click();
  await page.keyboard.type("Half a thought of the first");
  await markDocument(page);
  await endSession(page, context);
  await expect(page.getByText("Half a thought")).toHaveCount(0);

  await signInOverLesson(page, academy, second);
  await openNewComment(page);
  await expect(page.getByText("Half a thought")).toHaveCount(0);
  await newComment(page).click();
  await page.keyboard.type("What the second writes");

  expect(await isSameDocument(page)).toBe(true);

  // Each finds their own again.
  await context.clearCookies();
  await academy.signInAs(first);
  await openLesson(page, course, 1);
  await openNewComment(page);
  await expect(newComment(page)).toContainText("Half a thought of the first");
  await expect(newComment(page)).not.toContainText("the second");
  await context.clearCookies();
  await academy.signInAs(second);
  await openLesson(page, course, 1);
  await openNewComment(page);
  await expect(newComment(page)).toContainText("What the second writes");
});

test("a comment refused after another learner signed in goes back to its writer only", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse();
  const second = await academy.createLearner("other_reader");
  await academy.giveCourse(second, course);
  const first = await academy.signedInLearner("refused_writer");
  await academy.giveCourse(first, course);
  await postComment(page, course, "Already posted");

  await openLesson(page, course, 1);
  const held = await holdRequests(page, "POST", /\/lessons\/[^/]+\/threads$/u);
  await openNewComment(page);
  await newComment(page).click();
  await page.keyboard.type("Refused much later");
  await page.keyboard.press("Enter");
  await expect.poll(held.asked).toBe(1);
  await endSession(page, context);
  await signInOverLesson(page, academy, second);
  await openNewComment(page);
  held.refuse();
  await expect(
    page.getByText("Couldn't post your comment. Please try again."),
  ).toBeVisible();
  await expect(page.getByText("Refused much later")).toHaveCount(0);

  await context.clearCookies();
  await academy.signInAs(first);
  await openLesson(page, course, 1);
  await openNewComment(page);
  await expect(newComment(page)).toContainText("Refused much later");
});

test("a comment left half-written in a tab before drafts were kept per account is still there, once", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse();
  const second = await academy.createLearner("late_comer");
  await academy.giveCourse(second, course);
  const first = await academy.signedInLearner("old_draft");
  await academy.giveCourse(first, course);
  await openLesson(page, course, 1);
  await expect(
    page.getByRole("button", { name: "Open discussion composer" }),
  ).toBeVisible();
  await page.evaluate((slug) => {
    const text = "Written before the update";
    sessionStorage.setItem(
      `veolms-learning-${slug}-lesson-1-discussion-markdown-draft-v1`,
      JSON.stringify({
        format: "markdown",
        markdown: text,
        plainText: text,
      }),
    );
  }, course.slug);
  await page.reload();
  await openNewComment(page);
  await expect(newComment(page)).toContainText("Written before the update");

  await context.clearCookies();
  await academy.signInAs(second);
  await openLesson(page, course, 1);
  await openNewComment(page);
  await expect(newComment(page)).not.toContainText("before the update");
});

test("a link can be added in a browser without the Popover API (Safari 16)", async ({
  page,
  academy,
}) => {
  await page.addInitScript(() => {
    for (const name of ["popover", "showPopover", "hidePopover"])
      Reflect.deleteProperty(HTMLElement.prototype, name);
  });
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("old_safari");
  await academy.giveCourse(learner, course);

  await openLesson(page, course, 1);
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  const editor = page.getByRole("textbox", { name: "Write a comment" });
  await editor.click();
  await page.keyboard.type("the docs");
  await page.keyboard.press("ControlOrMeta+A");
  await page.getByRole("button", { name: "Show formatting" }).click();
  await page.getByRole("button", { name: "Add or edit link" }).click();
  const url = page.getByRole("textbox", { name: "Link URL" });
  await expect(url).toBeFocused();
  await snap(page, "composer-link-old-safari");
  // Typed and pressed as a person does: a box cut off could not be clicked.
  await url.click();
  await page.keyboard.type("https://example.com/docs");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(url).toHaveCount(0);
  await page.locator("[data-comment-post-button] button").first().click();
  await expect(
    commentWith(page, "the docs").getByRole("link", { name: "the docs" }),
  ).toHaveAttribute("href", "https://example.com/docs");
});
