/**
 * What a learner does without internet is kept on the device and sent when
 * it is back: once, in order, also when the browser was closed meanwhile.
 * It says "Waiting for internet" until the server has it, another account
 * never sees or sends it, and signing out asks first.
 */
import type { BrowserContext, Page } from "@playwright/test";
import type { LearningThread } from "@veolms/contracts";

import { API } from "./support/chatFiles";
import { PORTS } from "./support/ports";
import {
  expect,
  openLesson,
  test,
  type Academy,
  type TestCourse,
} from "./support/test";

const INTERNET = new RegExp(
  `^http://127\\.0\\.0\\.1:${PORTS.api}/|/robots\\.txt\\?connection`,
);
const WAITING = "Waiting for internet";
const LIST = /\/v1\/courses\/[^/]+\/lessons\/[^/]+\/discussions/u;
const POSTS = /\/v1\/courses\/[^/]+\/lessons\/[^/]+\/threads$/u;

/** The internet behind the Wi-Fi goes: the browser still says online. */
async function cutTheLine(context: BrowserContext) {
  await context.route(INTERNET, (route) => route.abort("connectionfailed"));
  return () => context.unroute(INTERNET);
}

async function learnerInLesson(page: Page, academy: Academy) {
  const course = await academy.createCourse({ title: "Train journey" });
  const learner = await academy.signedInLearner("traveller");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);
  await expect(
    page.getByRole("button", { name: /^1\. Lesson 1/u }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open discussion composer" }),
  ).toBeVisible();
  return { course, learner };
}

async function writeComment(page: Page, text: string) {
  await page.getByRole("button", { name: "Open discussion composer" }).click();
  await page.getByRole("textbox", { name: "Write a comment" }).click();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

const commentWith = (page: Page, text: string) =>
  page.locator("article[data-tap-gesture]", { hasText: text }).first();

/** Asked beside the page, so also while the page has no internet. */
async function onServer(page: Page, course: TestCourse) {
  const answer = await page.request.get(
    `${API}/courses/${course.id}/lessons/${course.lessons[0]!.id}/threads`,
  );
  expect(answer.ok(), await answer.text()).toBe(true);
  const { data } = (await answer.json()) as {
    data: { threads: LearningThread[] };
  };
  return data.threads;
}
const wordsOnServer = async (page: Page, course: TestCourse) =>
  (await onServer(page, course))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((thread) => thread.plainText);

async function openAppAgain(context: BrowserContext) {
  const page = await context.newPage();
  await page.goto("/");
  return page;
}

async function postComment(page: Page, course: TestCourse, content: string) {
  const lessonId = course.lessons[0]!.id;
  const answer = await page.request.post(
    `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
    { data: { courseId: course.id, lessonId, kind: "comment", content } },
  );
  expect(answer.ok(), await answer.text()).toBe(true);
  return ((await answer.json()) as { data: LearningThread }).data;
}

test("comments and a reply written offline survive closing the tab, and go once and in order", async ({
  page,
  context,
  academy,
}) => {
  const { course } = await learnerInLesson(page, academy);
  const reconnect = await cutTheLine(context);
  await writeComment(page, "Written in the tunnel");
  await expect(
    commentWith(page, "Written in the tunnel").getByText(WAITING),
  ).toBeVisible();
  await writeComment(page, "And one more");
  await commentWith(page, "Written in the tunnel")
    .getByRole("button", { name: "Reply", exact: true })
    .first()
    .click();
  const replyBox = page.getByRole("textbox", { name: /^Reply to/u });
  await expect(replyBox).toBeFocused();
  await page.keyboard.type("My own answer");
  await page.keyboard.press("Enter");
  await expect(
    page
      .getByRole("article")
      .filter({ hasText: "My own answer" })
      .last()
      .getByText(WAITING),
  ).toBeVisible();
  expect(await onServer(page, course)).toEqual([]);

  await page.close();
  await reconnect();
  const again = await openAppAgain(context);
  await expect
    .poll(() => wordsOnServer(again, course), { timeout: 45_000 })
    .toEqual(["Written in the tunnel", "And one more"]);
  await expect
    .poll(
      async () =>
        (await onServer(again, course)).find(
          (thread) => thread.plainText === "Written in the tunnel",
        )?.repliesCount,
    )
    .toBe(1);

  await openLesson(again, course, 1);
  await expect(commentWith(again, "And one more")).toBeVisible();
  await expect(again.getByText(WAITING)).toHaveCount(0);
  expect(await onServer(again, course)).toHaveLength(2);
});

test("a comment that waits is shown where the comments never loaded, and after a reload", async ({
  page,
  context,
  academy,
}) => {
  await context.route(LIST, (route) => route.abort("connectionfailed"));
  const { course } = await learnerInLesson(page, academy);
  const reconnect = await cutTheLine(context);
  await writeComment(page, "Still here");
  await expect(
    commentWith(page, "Still here").getByText(WAITING),
  ).toBeVisible();
  await reconnect();
  // Only this one request does not get through.
  await context.route(POSTS, (route) =>
    route.request().method() === "POST"
      ? route.abort("connectionfailed")
      : route.fallback(),
  );
  await openLesson(page, course, 1);
  await expect(commentWith(page, "Still here")).toBeVisible();
  await context.unroute(POSTS);
  await expect
    .poll(() => wordsOnServer(page, course), { timeout: 45_000 })
    .toEqual(["Still here"]);
});

test("a comment the server saved, its answer lost, is not posted twice", async ({
  page,
  academy,
}) => {
  const { course } = await learnerInLesson(page, academy);
  let lost = 0;
  await page.route(POSTS, async (route) => {
    if (route.request().method() !== "POST" || lost > 0) {
      return route.fallback();
    }
    lost += 1;
    await route.fetch();
    return route.abort("connectionreset");
  });
  const answered = page.waitForResponse(
    (response) => POSTS.test(response.url()) && response.status() === 201,
  );
  await writeComment(page, "Only once");
  await answered;
  await expect(commentWith(page, "Only once")).toBeVisible();
  expect(lost).toBe(1);
  expect(await wordsOnServer(page, course)).toEqual(["Only once"]);
});

test("online but no answer: the comment waits, and goes when answers come again", async ({
  page,
  context,
  academy,
}) => {
  const { course } = await learnerInLesson(page, academy);
  await context.route(INTERNET, () => undefined);
  await writeComment(page, "Into the void");
  await expect(
    commentWith(page, "Into the void").getByText(WAITING),
  ).toBeVisible({ timeout: 20_000 });
  await context.unroute(INTERNET);
  await expect
    .poll(() => wordsOnServer(page, course), { timeout: 45_000 })
    .toEqual(["Into the void"]);
  await expect(page.getByText(WAITING)).toHaveCount(0);
});

test("a very slow connection posts a comment once", async ({
  page,
  context,
  academy,
}) => {
  const { course } = await learnerInLesson(page, academy);
  await context.route(INTERNET, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    await route.fallback();
  });
  const answered = page.waitForResponse(
    (response) => POSTS.test(response.url()) && response.status() === 201,
  );
  await writeComment(page, "Slow but sure");
  await answered;
  await page.waitForTimeout(5_000);
  expect(await wordsOnServer(page, course)).toEqual(["Slow but sure"]);
});

test("several taps on Like offline: the last choice is what the server gets", async ({
  page,
  context,
  academy,
}) => {
  const { course } = await learnerInLesson(page, academy);
  await postComment(page, course, "Like me");
  await openLesson(page, course, 1);
  const like = commentWith(page, "Like me").getByRole("button", {
    name: /^(?:React|Remove Like reaction)/u,
  });
  await expect(like).toBeVisible();
  const reconnect = await cutTheLine(context);
  for (let tap = 0; tap < 3; tap += 1) {
    await like.click();
    await page.waitForTimeout(700);
  }
  expect((await onServer(page, course))[0]!.likesCount).toBe(0);

  await page.close();
  await reconnect();
  const again = await openAppAgain(context);
  await expect
    .poll(async () => (await onServer(again, course))[0]!.likesCount, {
      timeout: 45_000,
    })
    .toBe(1);
});

test("a like that waits in one tab does not undo a later choice made in another", async ({
  page,
  context,
  academy,
}) => {
  const { course } = await learnerInLesson(page, academy);
  await postComment(page, course, "Two minds");
  await openLesson(page, course, 1);
  const likeIn = (tab: Page) =>
    commentWith(tab, "Two minds").getByRole("button", {
      name: /^(?:React|Remove Like reaction)/u,
    });
  await expect(likeIn(page)).toBeVisible();
  const second = await context.newPage();
  // A tab with internet also sends what waits from other tabs, once it is
  // ready: past that, only the learner's own later choice is left to send.
  const looked = second.waitForResponse(/NotSentNotice/u);
  await openLesson(second, course, 1);
  await expect(likeIn(second)).toBeVisible();
  await looked;
  await second.waitForTimeout(2_000);
  const likes = async () => (await onServer(page, course))[0]!.likesCount;

  // Only the first tab has no internet.
  await page.route(INTERNET, (route) => route.abort("connectionfailed"));
  await likeIn(page).click();
  await page.waitForTimeout(2_000);
  expect(await likes()).toBe(0);

  await likeIn(second).click();
  await expect.poll(likes).toBe(1);
  await likeIn(second).click();
  await expect.poll(likes).toBe(0);

  // Neither the tab that stayed open sends it, nor the one loaded again.
  await page.unroute(INTERNET);
  await page.waitForTimeout(15_000);
  expect(await likes()).toBe(0);
  await page.reload();
  await expect(likeIn(page)).toBeVisible();
  await page.waitForTimeout(6_000);
  expect(await likes()).toBe(0);
});

test("a reply to a comment that is gone meanwhile comes back with its words", async ({
  page,
  context,
  academy,
}) => {
  const { course } = await learnerInLesson(page, academy);
  const thread = await postComment(page, course, "Soon gone");
  await openLesson(page, course, 1);
  await expect(commentWith(page, "Soon gone")).toBeVisible();
  const reconnect = await cutTheLine(context);
  await commentWith(page, "Soon gone")
    .getByRole("button", { name: "Reply", exact: true })
    .first()
    .click();
  await expect(page.getByRole("textbox", { name: /^Reply to/u })).toBeFocused();
  await page.keyboard.type("Words worth keeping");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Words worth keeping").first()).toBeVisible();
  const gone = await page.request.delete(`${API}/threads/${thread.id}`);
  expect(gone.ok(), await gone.text()).toBe(true);

  await page.close();
  await reconnect();
  const again = await openAppAgain(context);
  await expect(again.getByText("Your reply could not be sent.")).toBeVisible({
    timeout: 45_000,
  });
  await again.getByRole("button", { name: "Show" }).click();
  const notice = again.getByRole("dialog", {
    name: "Your reply could not be sent",
  });
  await expect(notice.getByText("Words worth keeping")).toBeVisible();
  await notice.getByRole("button", { name: "Delete it" }).click();
  await expect(notice).toBeHidden();
});

test("another account on this device neither sees nor sends what the first one wrote", async ({
  page,
  context,
  academy,
}) => {
  const { course } = await learnerInLesson(page, academy);
  const reconnect = await cutTheLine(context);
  await writeComment(page, "Not for others");
  await expect(
    commentWith(page, "Not for others").getByText(WAITING),
  ).toBeVisible();
  await page.close();
  await reconnect();

  // The first session ran out; somebody else signs in.
  const other = await academy.signedInLearner("next_person");
  await academy.giveCourse(other, course);
  const again = await context.newPage();
  await openLesson(again, course, 1);
  await expect(
    again.getByRole("button", { name: "Open discussion composer" }),
  ).toBeVisible();
  await expect
    .poll(
      () =>
        again.evaluate(
          () =>
            new Promise<number>((resolve) => {
              const open = indexedDB.open("veolms-waiting-actions");
              open.onsuccess = () => {
                const db = open.result;
                if (!db.objectStoreNames.contains("actions"))
                  return resolve(-1);
                const count = db
                  .transaction("actions")
                  .objectStore("actions")
                  .count();
                count.onsuccess = () => {
                  db.close();
                  resolve(count.result);
                };
              };
            }),
        ),
      { timeout: 30_000 },
    )
    .toBe(0);
  await expect(again.getByText("Not for others")).toHaveCount(0);
  expect(await onServer(again, course)).toEqual([]);
});

test("what waits in a page still open does not go out as the person who signed in meanwhile", async ({
  page,
  context,
  academy,
}) => {
  const { course } = await learnerInLesson(page, academy);
  const next = await academy.createLearner("next_person");
  await academy.giveCourse(next, course);
  const reconnect = await cutTheLine(context);
  await writeComment(page, "Not in your name");
  await expect(
    commentWith(page, "Not in your name").getByText(WAITING),
  ).toBeVisible();

  // Someone else signs in in another tab; this page hears of it only later.
  let hear = () => {};
  const sending = new Promise<void>((resolve) => (hear = resolve));
  await page.route(`${API}/auth/me`, async (route) => {
    await sending;
    await route.fallback();
  });
  await academy.signInAs(next);
  const answered = page.waitForResponse(
    (answer) =>
      answer.request().method() === "POST" && POSTS.test(answer.url()),
    { timeout: 45_000 },
  );
  await reconnect();
  await answered;
  expect(await onServer(page, course)).toEqual([]);
  hear();
  await expect(page.getByText("Not in your name")).toHaveCount(0);
  expect(await onServer(page, course)).toEqual([]);
});

test("signing out asks first while something is not sent, and then deletes it", async ({
  page,
  context,
  academy,
}) => {
  const { course, learner } = await learnerInLesson(page, academy);
  const reconnect = await cutTheLine(context);
  await writeComment(page, "Never sent");
  await expect(
    commentWith(page, "Never sent").getByText(WAITING),
  ).toBeVisible();
  await page.close();
  await reconnect();
  await context.route(POSTS, (route) =>
    route.fulfill({ status: 503, json: { success: false } }),
  );

  const again = await openAppAgain(context);
  const menu = again.getByRole("complementary", { name: "Student navigation" });
  await menu
    .getByRole("button", {
      name: new RegExp(`^${learner.displayName}, .*Open profile menu$`, "u"),
    })
    .click();
  await again.getByRole("menuitem", { name: "Logout" }).click();
  const confirm = again.getByRole("dialog", { name: "Sign out?" });
  await expect(
    confirm.getByText("1 thing you did here is not sent yet"),
  ).toBeVisible();
  await confirm.getByRole("button", { name: "Sign out and delete" }).click();
  await expect(menu.getByRole("button", { name: /^Login/u })).toBeVisible();

  await context.unroute(POSTS);
  await academy.signInAs(await academy.onAnotherDevice(learner));
  await openLesson(again, course, 1);
  await again.waitForTimeout(6_000);
  expect(await onServer(again, course)).toEqual([]);
});

test("signing out that fails without internet deletes nothing", async ({
  page,
  context,
  academy,
}) => {
  const { course, learner } = await learnerInLesson(page, academy);
  const reconnect = await cutTheLine(context);
  await writeComment(page, "Still wanted");
  await expect(
    commentWith(page, "Still wanted").getByText(WAITING),
  ).toBeVisible();
  await page
    .getByRole("complementary", { name: "Student navigation" })
    .getByRole("button", {
      name: new RegExp(`^${learner.displayName}, .*Open profile menu$`, "u"),
    })
    .click();
  await page.getByRole("menuitem", { name: "Logout" }).click();
  await page.getByRole("button", { name: "Sign out and delete" }).click();
  await expect(page.getByText(/still signed in/iu).first()).toBeVisible();
  await reconnect();
  await page.close();
  const again = await openAppAgain(context);
  await expect
    .poll(() => wordsOnServer(again, course), { timeout: 45_000 })
    .toEqual(["Still wanted"]);
});

test("what signing out deletes stays deleted when the page closes before the server answers", async ({
  page,
  context,
  academy,
}) => {
  const { course, learner } = await learnerInLesson(page, academy);
  const reconnect = await cutTheLine(context);
  await writeComment(page, "Deleted on the way out");
  await expect(
    commentWith(page, "Deleted on the way out").getByText(WAITING),
  ).toBeVisible();
  await context.route(POSTS, (route) =>
    route.fulfill({ status: 503, json: { success: false } }),
  );
  await reconnect();
  // The session ends, but the page never hears of it.
  let ended = false;
  await context.route(/\/v1\/auth\/logout$/u, async (route) => {
    await route.fetch();
    ended = true;
  });
  await page.goto("/");
  const menu = page.getByRole("complementary", { name: "Student navigation" });
  await menu
    .getByRole("button", {
      name: new RegExp(`^${learner.displayName}, .*Open profile menu$`, "u"),
    })
    .click();
  await page.getByRole("menuitem", { name: "Logout" }).click();
  await page.getByRole("button", { name: "Sign out and delete" }).click();
  await expect(menu.getByRole("button", { name: /^Login/u })).toBeVisible();
  await expect.poll(() => ended).toBe(true);
  await page.close();

  await context.unroute(POSTS);
  await academy.signInAs(await academy.onAnotherDevice(learner));
  const again = await context.newPage();
  await openLesson(again, course, 1);
  await again.waitForTimeout(8_000);
  expect(await onServer(again, course)).toEqual([]);
});

test("a notification setting changed offline is kept and saved later", async ({
  page,
  context,
  academy,
}) => {
  await academy.signedInLearner("settings");
  await page.goto("/settings/notifications");
  const setting = page.getByRole("switch").first();
  await expect(setting).toBeEnabled();
  const before = await setting.getAttribute("aria-checked");
  const reconnect = await cutTheLine(context);
  await setting.click();
  await expect(setting).not.toHaveAttribute("aria-checked", before!);
  await expect(page.getByText(WAITING)).toBeVisible();

  await page.close();
  await reconnect();
  const saved = context.waitForEvent("response", {
    predicate: (response) =>
      response.url().endsWith("/v1/notification-preferences") &&
      response.request().method() === "PUT",
    timeout: 45_000,
  });
  const again = await openAppAgain(context);
  expect((await saved).ok()).toBe(true);
  await again.goto("/settings/notifications");
  await expect(again.getByRole("switch").first()).not.toHaveAttribute(
    "aria-checked",
    before!,
  );
});

/** A lesson with one note of the learner's, asked for and changed beside the page. */
async function learnerWithNote(page: Page, academy: Academy, content: string) {
  const { course } = await learnerInLesson(page, academy);
  const lessonId = course.lessons[0]!.id;
  const made = await page.request.post(`${API}/notes`, {
    data: { courseId: course.id, lessonId, content },
  });
  expect(made.ok(), await made.text()).toBe(true);
  const { id } = ((await made.json()) as { data: { id: string } }).data;
  const notes = async (tab: Page) => {
    const answer = await tab.request.get(
      `${API}/notes?mine=true&lessonId=${lessonId}`,
    );
    expect(answer.ok(), await answer.text()).toBe(true);
    return (
      (await answer.json()) as {
        data: { notes: { id: string; plainText: string }[] };
      }
    ).data.notes;
  };
  return {
    course,
    /** The words of the note itself. */
    words: async (tab = page) =>
      (await notes(tab)).find((note) => note.id === id)?.plainText,
    otherVersions: async (tab = page) =>
      (await notes(tab))
        .filter((note) => note.id !== id)
        .map(({ plainText }) => plainText),
    changeElsewhere: async (words: string) => {
      const answer = await page.request.patch(`${API}/notes/${id}`, {
        data: { content: words },
      });
      expect(answer.ok(), await answer.text()).toBe(true);
    },
  };
}

async function editNote(page: Page, words: string) {
  await page
    .getByRole("button", { name: /^More actions for / })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Edit note" }).click();
  const editor = page.getByRole("textbox", { name: "Edit note" });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(words);
  await expect(editor).toContainText(words);
  await page.keyboard.press("Enter");
}

test("a note changed offline, twice, is sent with its last words", async ({
  page,
  context,
  academy,
}) => {
  const { course, words, otherVersions } = await learnerWithNote(
    page,
    academy,
    "Before the tunnel",
  );
  await openLesson(page, course, 1);
  await expect(page.getByText("Before the tunnel")).toBeVisible();
  const reconnect = await cutTheLine(context);
  await editNote(page, "In the tunnel");
  await expect(
    commentWith(page, "In the tunnel").getByText(WAITING),
  ).toBeVisible();
  await editNote(page, "Still in the tunnel");
  await expect(
    commentWith(page, "Still in the tunnel").getByText(WAITING),
  ).toBeVisible();
  expect(await words()).toBe("Before the tunnel");

  await page.close();
  await reconnect();
  const again = await openAppAgain(context);
  await openLesson(again, course, 1);
  await expect(again.getByText("Still in the tunnel")).toBeVisible();
  await expect(again.getByText(WAITING)).toHaveCount(0, { timeout: 45_000 });
  expect(await words(again)).toBe("Still in the tunnel");
  expect(await otherVersions(again)).toEqual([]);
});

test("a note changed offline and on another device: the newest is shown, the other one is kept", async ({
  page,
  context,
  academy,
}) => {
  const { course, words, otherVersions, changeElsewhere } =
    await learnerWithNote(page, academy, "The first words");
  await openLesson(page, course, 1);
  await expect(page.getByText("The first words")).toBeVisible();
  const reconnect = await cutTheLine(context);
  await editNote(page, "Written on the train");
  await expect(
    commentWith(page, "Written on the train").getByText(WAITING),
  ).toBeVisible();
  await changeElsewhere("Written later on the laptop");

  await reconnect();
  await expect(page.getByText("Written later on the laptop")).toBeVisible({
    timeout: 45_000,
  });
  // The other one can be opened and read, and says what it is.
  await expect(
    commentWith(page, "The other version of a note").getByText(
      "Written on the train",
    ),
  ).toBeVisible();
  expect(await words()).toBe("Written later on the laptop");
  expect(await otherVersions()).toHaveLength(1);
});

test("a note changed offline on the Discussions page closes its editor and is sent later", async ({
  page,
  context,
  academy,
}) => {
  const { words } = await learnerWithNote(page, academy, "On the big list");
  await page.goto("/discussions/notes");
  await page.getByText("On the big list").first().click();
  const panel = page.getByRole("complementary", { name: "Discussion details" });
  await expect(panel.getByText("On the big list")).toBeVisible();
  const reconnect = await cutTheLine(context);
  await panel.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: "Edit note" }).click();
  const editor = page.getByRole("textbox", { name: "Edit note" });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Changed from the list");
  await panel.getByRole("button", { name: /^Save/u }).click();
  await expect(editor).toBeHidden();
  await expect(panel.getByText("Changed from the list")).toBeVisible();
  await expect(panel.getByText(WAITING)).toBeVisible();
  expect(await words()).toBe("On the big list");

  await reconnect();
  await expect
    .poll(() => words(), { timeout: 45_000 })
    .toBe("Changed from the list");
  await expect(panel.getByText(WAITING)).toBeHidden();
});
