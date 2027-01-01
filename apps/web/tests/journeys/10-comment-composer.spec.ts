/**
 * The comment box under a lesson: Enter posts a public comment straight
 * away, Shift+Enter adds a new line, and the arrow beside Post picks what is
 * posted (Q&A, note) and who sees it; the button says what it will do.
 */
import type { BrowserContext, Page } from "@playwright/test";
import type { LearningThread } from "@veolms/contracts";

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

/** Opens the Discussions page's panel on a comment of one's own. */
async function openOwnCommentInPanel(
  page: Page,
  academy: Academy,
  content: string,
) {
  const course = await academy.createCourse({ title: "Panel course" });
  await academy.giveCourse(await academy.signedInLearner("panel"), course);
  await postComment(page, course, content);
  await page.goto("/discussions/all");
  await page.getByText(content).first().click();
  await expect(page.getByRole("textbox", { name: /Reply to/u })).toBeVisible();
}

/** Changes the comment in the panel and presses Save, which waits. */
async function saveSlowlyInPanel(page: Page, added: string) {
  let answer!: () => void;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/v1\/threads\/[^/]+$/u, async (route) => {
    if (route.request().method() === "PATCH") await answered;
    await route.fallback();
  });
  await page
    .getByRole("button", { name: "More actions for discussion" })
    .last()
    .click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await typeAtEnd(page, added);
  const asked = page.waitForRequest((request) => request.method() === "PATCH");
  const saved = page.waitForResponse(
    (response) => response.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await asked;
  return async () => {
    answer();
    expect((await saved).ok()).toBe(true);
  };
}

test("an edit saved after its panel was closed is not offered again", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOwnCommentInPanel(page, academy, "A comment to correct");
  const finishSaving = await saveSlowlyInPanel(page, ", corrected");
  await page.goBack();
  await expect(editBox(page)).toHaveCount(0);
  await finishSaving();
  await expect(page.getByText("Changes saved")).toBeVisible();

  await page.getByText("A comment to correct, corrected").first().click();
  await expect(page.getByRole("textbox", { name: /Reply to/u })).toBeVisible();
  await page.waitForTimeout(1_000);
  await expect(editBox(page)).toHaveCount(0);
});

test("words typed while an edit is being saved stay in the editor", async ({
  page,
  academy,
}) => {
  await openOwnCommentInPanel(page, academy, "A comment to extend");
  const finishSaving = await saveSlowlyInPanel(page, ", first");
  await typeAtEnd(page, ", second");
  await finishSaving();
  await expect(page.getByText("Changes saved")).toBeVisible();
  await expect(editBox(page)).toContainText(
    "A comment to extend, first, second",
  );

  // Also after a reload, which opens the panel again, and they can be saved.
  await page.reload();
  await expect(editBox(page)).toContainText(
    "A comment to extend, first, second",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editBox(page)).toHaveCount(0);
  await expect(
    page.getByText("A comment to extend, first, second").first(),
  ).toBeVisible();
});

test("the first words, taken back while others are being saved, are kept", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOwnCommentInPanel(page, academy, "A comment to take back");
  const finishSaving = await saveSlowlyInPanel(page, "!!");
  await typeAtEnd(page, "");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect(editBox(page)).toHaveText("A comment to take back");
  await page.goBack();
  await expect(editBox(page)).toHaveCount(0);
  await finishSaving();
  await expect(page.getByText("Changes saved")).toBeVisible();

  await page.getByText("A comment to take back!!").first().click();
  await expect(editBox(page)).toHaveText("A comment to take back");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editBox(page)).toHaveCount(0);
  await expect(page.getByText("A comment to take back!!")).toHaveCount(0);
});

test("the first words are saved again although the panel still shows them as the saved ones", async ({
  page,
  academy,
}) => {
  await openOwnCommentInPanel(page, academy, "A comment to take back");
  const finishSaving = await saveSlowlyInPanel(page, "!!");
  await typeAtEnd(page, "");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await expect(editBox(page)).toHaveText("A comment to take back");
  // The page reads the saved comment again, slowly.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/v1\//u, async (route) => {
    if (route.request().method() === "GET") await held;
    await route.fallback();
  });
  await finishSaving();
  const again = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await again;
  answer();
  await expect(editBox(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("A comment to take back").first()).toBeVisible();
  await expect(page.getByText("A comment to take back!!")).toHaveCount(0);
});

test("a discussion being deleted is not deleted a second time", async ({
  page,
  academy,
}) => {
  // With another one in the list, the panel keeps showing the one going.
  const course = await academy.createCourse({ title: "Delete once course" });
  await academy.giveCourse(await academy.signedInLearner("once"), course);
  await postComment(page, course, "Another comment");
  await postComment(page, course, "A comment deleted once");
  await page.goto("/discussions/all");
  await page.getByText("A comment deleted once").first().click();
  await expect(page.getByRole("textbox", { name: /Reply to/u })).toBeVisible();
  const held = await holdRequests(page, "DELETE", /\/v1\/threads\/[^/]+$/u);
  const pressDelete = async () => {
    await page
      .getByRole("button", { name: "More actions for discussion" })
      .last()
      .click();
    await page.getByRole("menuitem", { name: "Delete comment" }).click();
  };
  const confirm = page.getByRole("menuitem", { name: "Confirm delete" });
  await pressDelete();
  await confirm.click();
  await expect.poll(held.asked).toBe(1);

  await pressDelete();
  await page.waitForTimeout(500);
  // At once: a menu left alone closes by itself and would pass too.
  expect(await confirm.count()).toBe(0);
  await page.keyboard.press("Escape");

  // Refused: it can be deleted again.
  held.refuse();
  await expect(page.getByText("Couldn't delete comment")).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await pressDelete();
  await confirm.click();
  await expect(page.getByText("Comment deleted")).toBeVisible();
  await expect(page.getByText("A comment deleted once")).toHaveCount(0);
});

test("a discussion whose deletion is refused stays open", async ({
  page,
  academy,
}) => {
  await openOwnCommentInPanel(page, academy, "A comment that stays");
  const held = await holdRequests(page, "DELETE", /\/v1\/threads\/[^/]+$/u);
  await page
    .getByRole("button", { name: "More actions for discussion" })
    .last()
    .click();
  await page.getByRole("menuitem", { name: "Delete comment" }).click();
  await page.getByRole("menuitem", { name: "Confirm delete" }).click();
  await expect.poll(held.asked).toBe(1);
  held.refuse();
  await expect(page.getByText("Couldn't delete comment")).toBeVisible();
  const reply = page.getByRole("textbox", { name: /Reply to/u });
  await expect(reply).toBeVisible();

  // Deleted for real, it leaves the panel.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page
    .getByRole("button", { name: "More actions for discussion" })
    .last()
    .click();
  await page.getByRole("menuitem", { name: "Delete comment" }).click();
  await page.getByRole("menuitem", { name: "Confirm delete" }).click();
  await expect(page.getByText("Comment deleted")).toBeVisible();
  await expect(reply).toHaveCount(0);
  await expect(page.getByText("A comment that stays")).toHaveCount(0);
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
  return ((await reply.json()) as { data: LearningThread }).data.id;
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

test("a comment whose file is still on its way is not posted as the learner who signed in meanwhile", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse();
  const second = await academy.createLearner("later_poster");
  await academy.giveCourse(second, course);
  const first = await academy.signedInLearner("file_sender");
  await academy.giveCourse(first, course);
  await postComment(page, course, "Already posted");

  // The tests have no file store: the upload is answered here, once the
  // second learner is in.
  const id = crypto.randomUUID();
  let arrive!: () => void;
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  let uploading = false;
  const answer = (path: RegExp, data: () => object) =>
    page.route(path, async (route) => {
      const { origin = "*" } = route.request().headers();
      const headers = {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type, x-csrf-token",
      };
      if (route.request().method() === "OPTIONS")
        return route.fulfill({ status: 204, headers });
      return route.fulfill({ headers, json: { success: true, data: data() } });
    });
  await answer(/\/attachments\/initiate$/u, () => ({
    attachmentId: id,
    uploadUrl: new URL("/pretend-file-store", page.url()).href,
  }));
  await page.route(/\/pretend-file-store$/u, async (route) => {
    uploading = true;
    await arrived;
    await route.fulfill({ status: 200 });
  });
  await answer(/\/attachments\/complete$/u, () => ({
    id,
    kind: "document",
    fileName: "plan.txt",
    fileUrl: "/pretend-file-store",
    mimeType: "text/plain",
    fileSize: 8,
  }));
  let posted = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      /\/lessons\/[^/]+\/threads$/u.test(request.url())
    )
      posted += 1;
  });

  await openLesson(page, course, 1);
  await openNewComment(page);
  await newComment(page).click();
  await page.keyboard.type("Mine, with a file");
  await page
    .getByLabel("Choose image, video, document, or code file")
    .setInputFiles({
      name: "plan.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("My plan."),
    });
  await expect(
    page.getByRole("button", { name: "Remove plan.txt" }),
  ).toBeVisible();
  await newComment(page).click();
  await page.keyboard.press("Enter");
  await expect.poll(() => uploading).toBe(true);
  await endSession(page, context);
  await signInOverLesson(page, academy, second);
  arrive();
  await expect(
    page.getByText("Couldn't post your comment. Please try again."),
  ).toBeVisible();
  expect(posted).toBe(0);

  await context.clearCookies();
  await academy.signInAs(first);
  await openLesson(page, course, 1);
  await openNewComment(page);
  await expect(newComment(page)).toContainText("Mine, with a file");
});

test("a comment from before the update survives a full browser storage", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("full_storage");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await page.evaluate((slug) => {
    const text = `Written before the update. ${"More of it. ".repeat(400)}`;
    sessionStorage.setItem(
      `veolms-learning-${slug}-lesson-1-discussion-markdown-draft-v1`,
      JSON.stringify({ format: "markdown", markdown: text, plainText: text }),
    );
    // Room for a few small things, not for the comment a second time.
    let size = 4_000_000;
    let filler = "";
    while (size > 1_000) {
      try {
        sessionStorage.setItem("filler", filler + "x".repeat(size));
        filler += "x".repeat(size);
      } catch {
        size = Math.floor(size / 2);
      }
    }
    sessionStorage.setItem("filler", filler.slice(3_000));
  }, course.slug);
  const isThere = async () => {
    await openNewComment(page);
    await expect(newComment(page)).toContainText("Written before the update");
  };
  await page.reload();
  await isThere();
  // Another lesson and back, in the same page.
  await lessonInList(page, 2).click();
  await expect(page).toHaveURL(/lecture-2/u);
  await lessonInList(page, 1).click();
  await expect(page).toHaveURL(/lecture-1/u);
  await isThere();
  await page.reload();
  await isThere();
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

test("a reply edited in the list and in its thread at once has one text", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("two_forms");
  await academy.giveCourse(learner, course);
  const threadId = await postComment(page, course, "Open in two places");
  const answered = await page.request.post(
    `${API}/threads/${threadId}/replies`,
    { data: { content: "My answer" } },
  );
  expect(answered.ok(), await answered.text()).toBe(true);

  await openLesson(page, course, 1);
  await commentWith(page, "Open in two places")
    .getByRole("button", { name: "View 1 reply" })
    .click();
  const answer = page
    .locator('article[id^="discussion-entry-"]', { hasText: "My answer" })
    .last();
  const more = answer.getByRole("button", { name: /^More actions for/u });
  // Scrolled to first: this menu closes when the page scrolls, and a click
  // that scrolls by itself opens it before the page has heard of the scroll.
  await more.scrollIntoViewIfNeeded();
  await more.click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const forms = page.getByRole("textbox", { name: /^Edit reply by/u });
  await expect(forms).toHaveCount(1);
  await openThread(page, "Open in two places");
  await expect(forms).toHaveCount(2);
  await forms.last().click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(", from the thread");
  await expect(forms.last()).toHaveText("My answer, from the thread");
  await expect(forms.first()).toHaveText("My answer, from the thread");

  // The other form follows without taking the keyboard.
  await page.keyboard.type(" too");
  await expect(forms.first()).toHaveText("My answer, from the thread too");
  await expect(forms.last()).toBeFocused();
  // Typed in at once, before it has followed: the older words still lose.
  await page.keyboard.type(" again");
  await forms.first().click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("!");
  for (const form of [forms.first(), forms.last()])
    await expect(form).toHaveText(/^My answer, from the thread too again!?$/u);

  await closeThread(page);
  await forms.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(", then the list");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(forms).toHaveCount(0);
  await expect(
    page.getByText(/^My answer, from the thread too again!?, then the list$/u),
  ).toBeVisible();

  // This form has followed the other one before: opened again, it has the
  // keyboard again.
  await answer.getByRole("button", { name: /^More actions for/u }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await expect(forms).toBeFocused();
});

test("words typed in one reply form are not lost to a key in the other as it takes them over", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("two_forms_key");
  await academy.giveCourse(learner, course);
  const threadId = await postComment(page, course, "Open in two places");
  const answered = await page.request.post(
    `${API}/threads/${threadId}/replies`,
    { data: { content: "My answer" } },
  );
  expect(answered.ok(), await answered.text()).toBe(true);

  await openLesson(page, course, 1);
  await commentWith(page, "Open in two places")
    .getByRole("button", { name: "View 1 reply" })
    .click();
  const more = page
    .locator('article[id^="discussion-entry-"]', { hasText: "My answer" })
    .last()
    .getByRole("button", { name: /^More actions for/u });
  await more.scrollIntoViewIfNeeded();
  await more.click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const forms = page.getByRole("textbox", { name: /^Edit reply by/u });
  await expect(forms).toHaveCount(1);
  await openThread(page, "Open in two places");
  await expect(forms).toHaveCount(2);
  await forms.last().click();
  await page.keyboard.press("ControlOrMeta+End");

  // The other form takes the words over once the typing has rested for 400 ms.
  // A key lands in it right then, before its new editor is on the page.
  const other = await forms.first().elementHandle();
  await page.evaluate((box) => {
    const start = window.setTimeout.bind(window);
    window.setTimeout = ((run: () => void, wait?: number) =>
      start(() => {
        run();
        if (wait !== 400 || !box?.isConnected) return;
        (box as HTMLElement).focus();
        document.execCommand("insertText", false, "!");
        document.documentElement.dataset.keyLanded = "true";
      }, wait)) as typeof window.setTimeout;
  }, other);
  await page.keyboard.insertText(", from the thread");
  await expect(page.locator("html[data-key-landed]")).toHaveCount(1);
  for (const form of [forms.first(), forms.last()])
    await expect(form).toContainText("My answer, from the thread");
});

test("a refused reply does not land beside a file chosen for the next one", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("next_file");
  await academy.giveCourse(learner, course);
  await postComment(page, course, "Two replies to this");

  await openLesson(page, course, 1);
  const held = await holdRequests(
    page,
    "POST",
    /\/v1\/threads\/[^/]+\/replies$/u,
  );
  await openThread(page, "Two replies to this");
  await replyBox(page).click();
  await page.keyboard.type("The first reply");
  await page.getByRole("button", { name: "Post reply" }).click();
  await expect.poll(held.asked).toBe(1);
  await expect(replyBox(page)).not.toContainText("The first reply");
  await page
    .locator("[data-thread-reply-composer]")
    .getByLabel("Choose image, video, document, or code file")
    .setInputFiles({
      name: "second.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("For the second reply."),
    });
  const file = page.getByRole("button", { name: "Remove second.txt" });
  await expect(file).toBeVisible();

  held.refuse();
  await expect(
    page.getByText("Couldn't post your reply. Please try again."),
  ).toBeVisible();
  await page.waitForTimeout(500);
  await expect(file).toBeVisible();
  expect(await replyBox(page).textContent()).not.toContain("The first reply");
  expect(
    await page.evaluate(
      () =>
        Object.values({ ...sessionStorage }).filter((kept) =>
          kept.includes("The first reply"),
        ).length,
    ),
  ).toBe(1);

  // It waits until the next one is sent, and is not lost to it.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await file.click();
  await expect(file).toHaveCount(0);
  await replyBox(page).click();
  await page.keyboard.type("The second reply");
  await page.getByRole("button", { name: "Post reply" }).click();
  await expect(replyBox(page)).toHaveText("The first reply");
  await expect(page.getByText("The second reply").first()).toBeVisible();
});

test("a refused change of who sees a comment is not shown as made", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("refused_change");
  await academy.giveCourse(learner, course);
  for (const place of ["First", "Second", "Third", "Last"])
    await postComment(page, course, `${place} comment`);

  await openLesson(page, course, 1);
  await editComment(page, "Last comment");
  await typeAtEnd(page, ", corrected");
  await page.getByRole("button", { name: "Post options" }).click();
  await page.getByRole("radio", { name: /Unlisted/u }).click();
  await page.keyboard.press("Escape");
  // Closing the menu goes one step back, which would cancel the reload below.
  await page.waitForFunction(
    () => !("__veolmsOverlayHistoryEntry" in (window.history.state ?? {})),
  );

  // Opened again, its comment is further down the list, not loaded yet.
  let loadMore!: () => void;
  const moreAsked = new Promise<void>((resolve) => (loadMore = resolve));
  let refusedByNow = false;
  await page.route(/\/lessons\/[^/]+\/discussions\?/u, async (route) => {
    // The list as this page has it, not as the server would correct it.
    if (refusedByNow) return route.abort();
    const url = new URL(route.request().url());
    if (url.searchParams.has("cursor")) await moreAsked;
    url.searchParams.set("limit", "2");
    return route.continue({ url: url.href });
  });
  await page.reload();
  await expect(editBox(page)).toContainText("Last comment, corrected");
  await expect(commentWith(page, "First comment")).toBeVisible();
  await expect(commentWith(page, "Last comment")).toHaveCount(0);
  const held = await holdRequests(page, "PATCH", /\/v1\/threads\//u);
  await saveEdit(page);
  await expect.poll(held.asked).toBe(1);
  loadMore();
  const last = commentWith(page, "Last comment");
  await expect(async () => {
    await page.locator("article[data-tap-gesture]").last().hover();
    await page.mouse.wheel(0, 2_000);
    await expect(last).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(last.getByText("unlisted", { exact: true })).toBeVisible();

  refusedByNow = true;
  held.refuse();
  await expect(
    page.getByText("Failed to update discussion entry. Please try again."),
  ).toBeVisible();
  await expect(last).not.toContainText("corrected");
  await expect(last.getByText("unlisted", { exact: true })).toHaveCount(0);
});

test("a kept edit whose first text cannot be read is still saved", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("broken_kept");
  await academy.giveCourse(learner, course);
  for (const place of ["First", "Second", "Third", "Last"])
    await postComment(page, course, `${place} comment`);
  await openLesson(page, course, 1);
  await editComment(page, "Last comment");
  await typeAtEnd(page, ", corrected");
  await expect(editBox(page)).toContainText("Last comment, corrected");
  await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((name) =>
      name.includes("-editing-v1"),
    )!;
    const { before: _before, ...edit } = JSON.parse(
      sessionStorage.getItem(key)!,
    );
    sessionStorage.setItem(
      key,
      JSON.stringify({ ...edit, original: "not-json" }),
    );
  });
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

/** Keeps the editor's code from arriving until the returned call. */
async function holdEditorCode(page: Page) {
  let letItCome!: () => void;
  const comes = new Promise<void>((resolve) => (letItCome = resolve));
  await page.route(/DiscussionEditorImpl/u, async (route) => {
    await comes;
    return route.fallback();
  });
  return letItCome;
}

test("a reply typed as soon as its box has an editor is posted whole, also on a phone that draws slowly", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("slow_phone"), course);
  await postComment(page, course, "Asked from a slow phone");
  const letEditorCome = await holdEditorCode(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/discussions/all");
  await page.getByText("Asked from a slow phone").first().click();
  await replyBox(page).click();
  // From here each picture is drawn late, as when the phone is busy: what the
  // panel does "with the next picture" falls into the typing.
  await page.evaluate(() => {
    const nextFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (draw) =>
      window.setTimeout(() => nextFrame(draw), 1_500);
  });
  letEditorCome();
  await expect(replyBox(page)).toHaveAttribute("contenteditable", "true");
  await page.keyboard.type("Every letter of my reply", { delay: 80 });
  await expect(replyBox(page)).toHaveText("Every letter of my reply");
  await page.getByRole("button", { name: "Post reply" }).click();
  await expect(page.getByRole("region", { name: "Replies" })).toContainText(
    "Every letter of my reply",
  );
});

test("what is typed into a lesson's reply box before its editor has loaded is in the reply", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("early_keys"), course);
  await postComment(page, course, "Answer me at once");
  const letEditorCome = await holdEditorCode(page);
  await openLesson(page, course, 1);
  await commentWith(page, "Answer me at once")
    .getByRole("button", { name: "Reply", exact: true })
    .first()
    .click();
  await replyBox(page).click();
  await page.keyboard.type("Typed at once");
  letEditorCome();
  await expect(replyBox(page)).toHaveAttribute("contenteditable", "true");
  await page.keyboard.type(" and later");
  await expect(replyBox(page)).toHaveText("Typed at once and later");
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Typed at once and later", { exact: true }).last(),
  ).toBeVisible();
  await expect(replyBox(page)).not.toContainText("Typed at once");
});

test("words typed before the editor has loaded follow the kept ones, and stay when the panel is closed", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("kept_early"), course);
  await postComment(page, course, "Closed too soon");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/discussions/all");
  const letEditorCome = await holdEditorCode(page);
  // Loaded again: now the page has no editor yet.
  await page.reload();
  const open = () => page.getByText("Closed too soon").first().click();
  await open();
  await replyBox(page).click();
  await page.keyboard.type("One");
  await page.goBack();
  await expect(replyBox(page)).toHaveCount(0);
  await open();
  await replyBox(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" two");
  letEditorCome();
  await expect(replyBox(page)).toHaveAttribute("contenteditable", "true");
  await page.keyboard.type(" three");
  await expect(replyBox(page)).toHaveText("One two three");
});

test("whoever writes on as a refused reply comes back loses no letter", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("comes_back"), course);
  await postComment(page, course, "Answer refused");
  await openLesson(page, course, 1);
  const held = await holdRequests(
    page,
    "POST",
    /\/v1\/threads\/[^/]+\/replies$/u,
  );
  await openThread(page, "Answer refused");
  await replyBox(page).click();
  await page.keyboard.type("My answer");
  await page.keyboard.press("Enter");
  await expect.poll(held.asked).toBe(1);
  held.refuse();
  await expect(
    page.getByText("Couldn't post your reply. Please try again.").first(),
  ).toBeVisible();
  await expect(replyBox(page)).toHaveText("My answer");
  await page.keyboard.type(", once more");
  await expect(replyBox(page)).toHaveText("My answer, once more");
});

test("a letter typed just as the lesson's reply editor takes over keeps its place", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("quick_keys"), course);
  await postComment(page, course, "Answer me quickly");
  const letEditorCome = await holdEditorCode(page);
  await openLesson(page, course, 1);
  await commentWith(page, "Answer me quickly")
    .getByRole("button", { name: "Reply", exact: true })
    .first()
    .click();
  await replyBox(page).click();
  await page.keyboard.type("Typed at onc");
  // The next letter falls between the editor's arrival and its taking over,
  // too short a moment to hit from outside the page.
  await page.evaluate(() => {
    const simpleBox = document.activeElement;
    const arrival = new MutationObserver(() => {
      if (!document.querySelector('[role="textbox"][aria-label^="Reply to"]'))
        return;
      arrival.disconnect();
      if (document.activeElement === simpleBox)
        document.execCommand("insertText", false, "e");
    });
    arrival.observe(document.body, { childList: true, subtree: true });
  });
  letEditorCome();
  await expect(replyBox(page)).toHaveAttribute("contenteditable", "true");
  await expect(replyBox(page)).toHaveText("Typed at once");
  await page.keyboard.type(" and later");
  await expect(replyBox(page)).toHaveText("Typed at once and later");
});

test("an edit written after the reply box was used gets every letter", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await academy.giveCourse(await academy.signedInLearner("edit_after"), course);
  await postComment(page, course, "A comment to change");
  const letEditorCome = await holdEditorCode(page);
  await page.goto("/discussions/all");
  await page.getByText("A comment to change").first().click();
  await replyBox(page).click();
  letEditorCome();
  await expect(replyBox(page)).toHaveAttribute("contenteditable", "true");
  await expect(replyBox(page)).toBeFocused();

  // The panel is drawn again as the save starts and as it is answered.
  const finishSaving = await saveSlowlyInPanel(page, ", changed");
  await typeAtEnd(page, " twice");
  await finishSaving();
  await expect(page.getByText("Changes saved")).toBeVisible();
  await page.keyboard.type(", to the end");
  await expect(editBox(page)).toHaveText(
    "A comment to change, changed twice, to the end",
  );
  await expect(replyBox(page)).not.toContainText("end");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("an edit is cancelled by touch, and unsaved words are asked about first", async ({
    page,
    academy,
  }) => {
    const course = await academy.createCourse();
    const learner = await academy.signedInLearner("cancel_edit");
    await academy.giveCourse(learner, course);
    await postComment(page, course, "Closures keep their variables");
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "PATCH") sent.push(request.url());
    });
    await openLesson(page, course, 1);
    const cancel = page.getByRole("button", { name: "Cancel editing" });
    const question = page.getByRole("dialog", {
      name: "Discard your unsaved changes?",
    });

    // Nothing changed: it just closes.
    await editComment(page, "Closures keep their variables");
    await expect(editBox(page)).toHaveAttribute("contenteditable", "true");
    await cancel.tap();
    await expect(editBox(page)).toHaveCount(0);
    await expect(question).toHaveCount(0);

    await editComment(page, "Closures keep their variables");
    await typeAtEnd(page, " and more");
    await cancel.tap();
    await question.getByRole("button", { name: "Cancel" }).tap();
    await expect(question).toHaveCount(0);
    await expect(editBox(page)).toContainText("and more");

    await cancel.tap();
    await question.getByRole("button", { name: "Discard" }).tap();
    await expect(editBox(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Open discussion composer" }),
    ).not.toContainText("and more");
    await expect(
      commentWith(page, "Closures keep their variables"),
    ).not.toContainText("and more");
    expect(sent.filter((url) => url.includes("/threads"))).toEqual([]);
  });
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
