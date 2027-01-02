/**
 * Who can watch which lesson. Each course here has a free preview lesson
 * (lesson 1) and two locked ones (lessons 2 and 3), unless a test says
 * otherwise.
 *
 * "The video plays" means it really plays in Chrome: the player fetched the
 * video from the (test) CDN with its playback token, and the clock moved
 * past 2 seconds. "No video" means the page has no player at all, and the
 * CDN was never asked for that lesson's video.
 */
import type { Locator, Page } from "@playwright/test";

import {
  type Academy,
  expect,
  expectNoVideo,
  expectVideoToPlay,
  lessonInList,
  openCoursePage,
  openLesson,
  pauseVideo,
  test,
  type TestCourse,
} from "./support/test";

const NAMED_LESSONS = [
  { title: "Variables and types", preview: true },
  { title: "Arrays in depth", preview: true },
];

test("a visitor watches the free preview lesson, and the other lessons show as locked", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "React Mastery",
    price: 1299,
  });

  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  await expect(lessonInList(page, 1)).not.toHaveAccessibleName(/\blocked\b/u);
  await expect(lessonInList(page, 2)).toHaveAccessibleName(/\blocked\b/u);
  await expect(lessonInList(page, 3)).toHaveAccessibleName(/\blocked\b/u);

  // The CDN refuses a segment without the playback token (403), so
  // segments it served prove the player sent the token.
  const segments = (await academy.videoFilesRequested(course, 1)).filter(
    (request) => request.file.endsWith(".m4s"),
  );
  expect(segments.length).toBeGreaterThan(0);
  for (const segment of segments) {
    expect(segment.status, `${segment.file} was served`).toBe(200);
  }
});

test("a lesson in a list is a link: a click opens it here, Ctrl/Cmd-click in a new tab", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse({ lessons: NAMED_LESSONS });
  const address = (lesson: number) => `/learn/${course.slug}/lecture-${lesson}`;
  const at = (lesson: number) => new RegExp(`${address(lesson)}$`, "u");
  /** Marks the page: a full load of another address would lose the mark. */
  const markPage = () =>
    page.evaluate(() => {
      (window as unknown as { sameDocument?: boolean }).sameDocument = true;
    });
  const pageMarked = () =>
    page.evaluate(() => "sameDocument" in (window as object));
  const opensInNewTab = async (link: Locator, lesson: number) => {
    const opened = context.waitForEvent("page");
    await link.click({ modifiers: ["ControlOrMeta"] });
    const tab = await opened;
    await expect(tab).toHaveURL(at(lesson));
    await tab.close();
  };

  // The lesson list beside the player.
  await openLesson(page, course, 1);
  await expect(lessonInList(page, 2)).toHaveAttribute("href", address(2));
  await opensInNewTab(lessonInList(page, 2), 2);
  await expect(page).toHaveURL(at(1));
  await markPage();
  await lessonInList(page, 2).click();
  await expect(page).toHaveURL(at(2));
  expect(await pageMarked(), "opened without loading the page").toBe(true);

  // The curriculum on the course's page.
  await openCoursePage(page, course);
  await page.getByRole("button", { name: "Expand all sections" }).click();
  const row = page.getByRole("link", { name: /^1\. Variables and types/u });
  await expect(row).toHaveAttribute("href", address(1));
  await opensInNewTab(row, 1);
  await expect(page).toHaveURL(/\/overview$/u);
  await markPage();
  await row.click();
  await expect(page).toHaveURL(at(1));
  expect(await pageMarked(), "opened without loading the page").toBe(true);
});

test("coming back from a lesson finds the course's sections as they were left", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    lessons: [1, 2, 3, 4, 5].map((section) => ({
      title: `Topic ${section}`,
      preview: true,
      section,
    })),
  });
  // Not the lesson page's own list, which stays up for a moment on the way back.
  const curriculum = page.locator(
    'section[aria-labelledby="cov-curriculum-heading"]',
  );
  const section = (number: number) =>
    curriculum.getByRole("button", {
      name: new RegExp(`Section ${number}\\b`, "u"),
    });
  const lesson = curriculum.getByRole("link", { name: /^1\. Topic 5/u });

  await openCoursePage(page, course);
  await expect(section(3)).toBeVisible();
  await expect(section(5)).toHaveCount(0);
  await page.getByRole("button", { name: "Show all 5 sections" }).click();
  await section(5).click();
  await lesson.click();
  await expect(page).toHaveURL(/\/lecture-5$/u);

  await page.goBack();
  await expect(page).toHaveURL(/\/overview$/u);
  await expect(section(5)).toHaveAttribute("aria-expanded", "true");
  await expect(lesson).toBeVisible();
  await expect(section(1)).toHaveAttribute("aria-expanded", "false");

  // Lesson 5 plays on in the small player; it is not needed any more.
  const small = page.getByRole("complementary", { name: /^Mini player/u });
  await small.hover();
  await small.getByRole("button", { name: "Close", exact: true }).click();
  await expect(small).toHaveCount(0);

  // Back to the first few, which is kept too.
  await page.getByRole("button", { name: "Show first 3 sections" }).click();
  await expect(section(5)).toHaveCount(0);
  await section(1).click();
  await curriculum.getByRole("link", { name: /^1\. Topic 1\b/u }).click();
  await expect(page).toHaveURL(/\/lecture-1$/u);
  await page.goBack();
  await expect(section(1)).toHaveAttribute("aria-expanded", "true");
  await expect(section(5)).toHaveCount(0);
});

test("a visitor opening a locked lesson is asked to log in, and gets no video", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();

  await openLesson(page, course, 2);

  const lock = page.getByRole("alert");
  await expect(
    lock.getByRole("heading", { name: "Log in to dive in" }),
  ).toBeVisible();
  await expectNoVideo(page);
  expect(await academy.videoFilesRequested(course, 2)).toEqual([]);

  // "Log in" opens the sign-in window.
  await lock.getByRole("button", { name: "Log in" }).click();
  await expect(
    page.getByRole("dialog").getByRole("textbox", { name: "Email" }),
  ).toBeVisible();
});

test("a learner who has not bought the course is asked to unlock it, gets no video, and is taken to its price", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Node.js in Depth",
    price: 1299,
  });
  await academy.signedInLearner("not_bought");

  for (const lessonNumber of [2, 3]) {
    await openLesson(page, course, lessonNumber);
    const lock = page.getByRole("alert");
    await expect(
      lock.getByRole("heading", { name: "Ready to dive in?" }),
    ).toBeVisible();
    await expectNoVideo(page);
    expect(await academy.videoFilesRequested(course, lessonNumber)).toEqual([]);
  }

  // The preview lesson still plays for them.
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  // "Unlock the course" leads to the course's page and its price.
  await openLesson(page, course, 2);
  await page.getByRole("button", { name: "Unlock the course" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.slug}/overview$`, "u"),
  );
  const pricing = page.getByRole("region", {
    name: "Course pricing and enrollment",
  });
  await expect(pricing).toContainText("₹1,299");
  await expect(pricing.getByRole("button", { name: "Pay Now" })).toBeVisible();
});

test("a learner who has the course watches its locked lessons, and nothing shows as locked", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("has_course");
  await academy.giveCourse(learner, course);

  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  for (const lessonNumber of [1, 2, 3]) {
    await expect(lessonInList(page, lessonNumber)).not.toHaveAccessibleName(
      /\blocked\b/u,
    );
  }

  await openLesson(page, course, 3);
  await expectVideoToPlay(page);
});

test("signing out while a locked lesson plays stops it and locks it, also after coming back to it", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("signing_out_mid_lesson");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 2);
  await expectVideoToPlay(page);

  await page
    .getByRole("button", {
      name: new RegExp(`^${learner.displayName}, .*Open profile menu$`, "u"),
    })
    .click();
  await page.getByRole("menuitem", { name: "Logout" }).click();
  await page
    .getByRole("dialog", { name: "Sign out?" })
    .getByRole("button", { name: "Sign out" })
    .click();

  const loginLock = page
    .getByRole("alert")
    .getByRole("heading", { name: "Log in to dive in" });
  await expect(loginLock).toBeVisible();
  await expectNoVideo(page);

  // Another lesson, then back to the one that was playing: still the lock,
  // not the loader or "Something went wrong".
  await lessonInList(page, 3).click();
  await expect(loginLock).toBeVisible();
  await lessonInList(page, 2).click();
  await expect(loginLock).toBeVisible();
  await expectNoVideo(page);
});

test("when staff take the course away, its lessons lock again for that learner", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("losing_course");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 2);
  await expectVideoToPlay(page);

  await academy.takeCourseAway(learner, course);

  await openLesson(page, course, 2);
  await expect(
    page.getByRole("alert").getByRole("heading", { name: "Ready to dive in?" }),
  ).toBeVisible();
  await expectNoVideo(page);
});

test("one learner's course does not open it for another learner", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const owner = await academy.createLearner("owner");
  await academy.giveCourse(owner, course);
  await academy.signedInLearner("someone_else");

  await openLesson(page, course, 2);
  await expect(
    page.getByRole("alert").getByRole("heading", { name: "Ready to dive in?" }),
  ).toBeVisible();
  await expectNoVideo(page);
});

test("the next and previous buttons say which lesson they open, and open it", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({ lessons: NAMED_LESSONS });
  await openLesson(page, course, 1);

  const next = page.getByRole("button", {
    name: "Next lesson: Arrays in depth",
  });
  await next.hover();
  await expect(next.getByText("Arrays in depth")).toBeVisible();
  await next.click();

  await expect(page).toHaveURL(/lecture-2/u);
  await expect(
    page.getByRole("button", { name: "Previous lesson: Variables and types" }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Next lesson", exact: true }),
  ).toBeDisabled();
});

test("a lesson whose video is still being prepared says so, instead of a broken player", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    lessons: [{ preview: true }, { video: "processing" }],
  });
  const learner = await academy.signedInLearner("early");
  await academy.giveCourse(learner, course);

  await openLesson(page, course, 2);

  const notice = page.getByRole("alert");
  await expect(
    notice.getByRole("heading", { name: "Getting this video ready" }),
  ).toBeVisible();
  await expect(notice).toContainText("still being prepared");
  await expect(
    notice.getByRole("button", { name: "Check again" }),
  ).toBeVisible();
  await expectNoVideo(page);
});

test("a draft course is not found by learners, neither its page nor its lessons", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Unfinished Course",
    status: "draft",
  });
  await academy.signedInLearner("curious");

  await page.goto(`/courses/${course.slug}/overview`);
  await expect(page.getByText("Course not found")).toBeVisible();
  await expect(page.getByText("Unfinished Course")).toHaveCount(0);

  await openLesson(page, course, 1);
  await expect(page.getByText("Course not found")).toBeVisible();
  await expectNoVideo(page);
  expect(await academy.videoFilesRequested(course, 1)).toEqual([]);
});

test("a learner hides the lesson list from the list itself, and brings it back from the video", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  await openLesson(page, course, 1);
  const hide = page.getByRole("button", { name: "Hide lessons" });

  await expect(lessonInList(page, 2)).toBeVisible();
  await hide.press("Enter");
  await expect(lessonInList(page, 2)).not.toBeInViewport();
  await expect(hide).not.toBeInViewport();
  // The keyboard goes on to the page, not into the hidden list.
  await page.keyboard.press("Tab");
  await expect(
    page
      .getByRole("complementary", { name: "Course curriculum" })
      .locator(":focus"),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Open lessons" }).click();
  await expect(lessonInList(page, 2)).toBeInViewport();
  await expect(hide).toBeInViewport();
});

/** Pulls down with a real finger, in the middle of the screen: from the height of `from` to near the bottom. */
async function pullDown(page: Page, from: Locator) {
  const box = await from.boundingBox();
  const screen = page.viewportSize();
  if (!box || !screen) throw new Error("nothing on the screen to pull");
  const x = screen.width / 2;
  const top = box.y + box.height / 2;
  const bottom = screen.height - 20;
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: y === undefined ? [] : [{ x, y, id: 1 }],
    });
  await send("touchStart", top);
  const steps = 12;
  for (let step = 1; step <= steps; step += 1) {
    await send("touchMove", top + ((bottom - top) * step) / steps);
    await page.waitForTimeout(16);
  }
  await send("touchEnd");
  await cdp.detach();
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("a learner closes the lesson list with its own button", async ({
    page,
    academy,
  }) => {
    const course = await academy.createCourse();
    await openLesson(page, course, 1);
    await page.getByRole("button", { name: "Open lessons" }).click();
    await expect(lessonInList(page, 1)).toBeInViewport();

    // In reach as the list opens, which it does at the lesson being played.
    const hide = page.getByRole("button", { name: "Hide lessons" });
    await expect(hide).toBeInViewport();
    await hide.click();
    await expect(lessonInList(page, 1)).not.toBeInViewport();
  });

  test("a learner pulls the lesson list down with a finger, and goes on with the lesson", async ({
    page,
    academy,
  }) => {
    const course = await academy.createCourse({
      lessons: [{ preview: true }, { preview: true }],
    });
    await openLesson(page, course, 1);
    const openLessons = page.getByRole("button", { name: "Open lessons" });
    await openLessons.click();
    await expect(lessonInList(page, 1)).toBeInViewport();
    const hide = page.getByRole("button", { name: "Hide lessons" });
    await expect(hide).toBeInViewport();

    // From the list's top bar: a pull let go before halfway stays open.
    await pullDown(page, hide);
    await expect(lessonInList(page, 1)).not.toBeInViewport();

    // Nothing of the list is left over the page: what it covered takes a tap,
    // and the list opens again and leads to another lesson, which plays.
    await page
      .getByRole("button", { name: "Show more of the lesson description" })
      .click();
    await expect(
      page.getByRole("button", { name: "Show less of the lesson description" }),
    ).toBeVisible();
    await openLessons.click();
    await lessonInList(page, 2).click();
    await expect(page).toHaveURL(/\/lecture-2$/u);
    await expectVideoToPlay(page);
  });

  test("a learner who taps their course on the home page sees the lesson opening at once, then watches it", async ({
    page,
    academy,
  }) => {
    // Its own name: other tests' courses are on the home page too, under
    // "Explore More Courses".
    const course = await academy.createCourse();
    const learner = await academy.signedInLearner("on_a_phone");
    await academy.giveCourse(learner, course);

    // A slow phone on a slow network: the lesson page's code has not
    // arrived yet when the learner taps. It is held back until the test has
    // seen what the tap shows in the meantime.
    let releaseLessonCode = () => {};
    const lessonCodeHeld = new Promise<void>((resolve) => {
      releaseLessonCode = resolve;
    });
    await page.route(/\/src\/routes\/learning\.tsx/u, async (route) => {
      await lessonCodeHeld;
      await route.continue();
    });

    await page.goto("/");
    // On a phone the whole course card on the home page is one way into
    // the lesson; the course's name is where a finger lands on it.
    const courseName = page.getByRole("heading", {
      name: course.title,
      level: 2,
    });
    await expect(courseName).toBeVisible();
    const box = await courseName.boundingBox();
    if (!box) throw new Error("The course's name has no place on the screen");
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);

    // The tap is answered at once, before the lesson page is there.
    const opening = page.getByRole("status", { name: "Opening lesson" });
    await expect(opening).toBeVisible({ timeout: 2_000 });

    releaseLessonCode();
    await expect(page).toHaveURL(
      new RegExp(`/learn/${course.slug}/lecture-\\d+$`, "u"),
    );
    await expect(opening).toHaveCount(0);
    // A tap on the course means "watch it": the lesson opens playing, with
    // no Play to press.
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    await expectVideoToPlay(page);
  });

  test("the next button shows the name of the lesson it opens, without pointing at it", async ({
    page,
    academy,
  }) => {
    const course = await academy.createCourse({ lessons: NAMED_LESSONS });
    await openLesson(page, course, 1);
    await expect(
      page
        .getByRole("button", { name: "Next lesson: Arrays in depth" })
        .getByText("Arrays in depth"),
    ).toBeVisible();
  });
});

test("a visitor whose video stops arriving mid-lesson sees it buffering at once, and it plays on when the video comes", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();

  // The video's third part (4-6 s) is held back, as a connection that stops
  // sending does: playback runs out of video just before 4 s.
  let releaseVideo = () => {};
  const videoHeld = new Promise<void>((resolve) => {
    releaseVideo = resolve;
  });
  await page.route(/\/segment_002\.m4s/u, async (route) => {
    await videoHeld;
    // The player may have given that request up and asked again meanwhile.
    await route.continue().catch(() => undefined);
  });

  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 1);

  // The picture stops while the player still says it is playing. The
  // player holds it a moment before the last of the video has played, so a
  // little is still buffered: the moment no spinner showed before.
  await expect
    .poll(() => videoStandsStill(page), {
      message: "the video stops for want of its next part",
      timeout: 15_000,
    })
    .toBe(true);
  const buffering = page.getByRole("status", { name: "Buffering video" });
  await expect(buffering).toBeVisible({ timeout: 1_000 });

  releaseVideo();
  await expect
    .poll(() => videoSeconds(page), {
      message: "the video plays on past 5 seconds",
      timeout: 15_000,
    })
    .toBeGreaterThan(5);
  await expect(buffering).toHaveCount(0);
});

test("a lesson whose start answer is slow is asked for once more by itself, and opens with no failure shown", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const answers = await holdStartAnswers(page);

  await openLesson(page, course, 1);
  await expect
    .poll(() => answers.asked(), { timeout: 30_000 })
    .toBeGreaterThan(0);
  // After two seconds of silence, not after ten.
  await expect
    .poll(() => answers.asked(), {
      message: "the lesson is asked for a second time",
      timeout: 6_000,
      intervals: [100],
    })
    .toBe(2);
  await expect(page.getByRole("alert")).toHaveCount(0);

  // The first answer is the one that comes; the second never does.
  answers.release(1);
  await expectVideoToPlay(page);
});

test("a lesson whose start answer comes after the page said it is taking a while opens without a click", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const answers = await holdStartAnswers(page);

  await openLesson(page, course, 1);
  const notice = page
    .getByRole("alert")
    .getByRole("heading", { name: "This is taking a while" });
  await expect(notice).toBeVisible({ timeout: 40_000 });

  answers.release(1);
  await expect(notice).toHaveCount(0);
  await expectVideoToPlay(page);
});

test("a lesson opened while the connection is gone starts by itself when it returns", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse({
    lessons: [
      { preview: true },
      { preview: true },
      { preview: true },
      { preview: true },
    ],
  });
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  await context.setOffline(true);
  // Not the next lesson: its answer was asked for ahead.
  await lessonInList(page, 4).click();
  const notice = page
    .getByRole("alert")
    .getByRole("button", { name: "Try again" });
  await expect(notice).toBeVisible();

  await context.setOffline(false);
  await expect(notice).toHaveCount(0);
  // Not expectVideoToPlay: it presses Play while the lesson still loads.
  await expectToPlayByItself(page, academy, course, 4);
});

test("a lesson picked in the small player while the connection is gone starts by itself when it returns", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse({
    lessons: [{ preview: true }, { preview: true }, { preview: true }],
  });
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);
  const small = await minimizeLesson(page);

  await context.setOffline(true);
  // The next lesson's answer was asked for ahead; the one after's was not.
  await small.hover();
  const next = small.getByRole("button", { name: "Next lesson" });
  await next.click();
  await next.click();
  const retry = small.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();

  await context.setOffline(false);
  await expect(retry).toHaveCount(0);
  await expect(small).toHaveAccessibleName("Mini player for Lesson 3");
  await expectToPlayByItself(page, academy, course, 3);
});

test("a lesson that failed on its page starts in the small player when the connection returns", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse({
    lessons: [
      { preview: true },
      { preview: true },
      { preview: true },
      { preview: true },
    ],
  });
  await openLesson(page, course, 1);
  await expectVideoToPlay(page);

  // Only this lesson's answer is cut off: the page behind the small player
  // still has to load.
  const ask = /\/lessons\/4\/playback-bootstrap/u;
  await page.route(ask, (route) => route.abort("internetdisconnected"));
  await lessonInList(page, 4).click();
  await expect(
    page.getByRole("alert").getByRole("button", { name: "Try again" }),
  ).toBeVisible();
  const small = await minimizeLesson(page);
  const retry = small.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  // Not while the lesson's page is still there: it would ask by itself.
  await expect(
    page.getByRole("complementary", { name: "Course curriculum" }),
  ).toHaveCount(0);

  await context.setOffline(true);
  await page.unroute(ask);
  await context.setOffline(false);
  await expect(retry).toHaveCount(0);
  await expectToPlayByItself(page, academy, course, 4);
});

test("a lesson made small before its start answer came opens in the small player", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    lessons: [{ preview: true }, { preview: true }],
  });
  const answers = await holdStartAnswers(page);

  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  await lessonInList(page, 1).click();
  await minimizeLesson(page);
  // The lesson's page is gone, and its own ask with it.
  await expect(
    page.getByRole("complementary", { name: "Course curriculum" }),
  ).toHaveCount(0);
  for (let ask = 1; ask <= answers.asked(); ask += 1) answers.release(ask);
  await expectToPlayByItself(page, academy, course, 1);
});

test("a slow lesson picked in the small player does not take the place of another course opened since", async ({
  page,
  academy,
}) => {
  const lessons = [{ preview: true }, { preview: true }];
  const title = `Opened Course ${Date.now()}`;
  const first = await academy.createCourse({ lessons });
  const second = await academy.createCourse({ title, lessons });
  await academy.giveCourse(await academy.signedInLearner(), second);
  const answers = await holdStartAnswers(page, first.slug);

  await openLesson(page, first, 2);
  await expectVideoToPlay(page);
  let small = await minimizeLesson(page);
  await small.hover();
  await small.getByRole("button", { name: "Previous lesson" }).click();
  await expect(small).toHaveAccessibleName("Mini player for Lesson 1");

  // Another course's lesson of the same number, opened and made small too.
  await page.getByPlaceholder("Search courses...").fill(title);
  await page.getByRole("link", { name: `Start ${title}` }).click();
  await expect(small).toHaveCount(0);
  // "Start" plays it: no press of its own.
  await expect
    .poll(() => videoSeconds(page), { timeout: 25_000 })
    .toBeGreaterThan(1);
  small = await minimizeLesson(page);

  for (let ask = 1; ask <= answers.asked(); ask += 1) answers.release(ask);
  // Long enough for the late answer to have been taken.
  await page.waitForTimeout(4_000);
  expect(await academy.videoFilesRequested(first, 1)).toEqual([]);
  await expect(small).toBeVisible();
  await expect(small.getByRole("button", { name: "Try again" })).toHaveCount(0);
  expect(await academy.videoFilesRequested(second, 1)).not.toEqual([]);
});

test("tapping the lesson that is already loading in the small player does not stop it from opening", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    lessons: [{ preview: true }, { preview: true }],
  });
  const answers = await holdStartAnswers(page);

  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  const small = await minimizeLesson(page);
  await expect(
    page.getByRole("complementary", { name: "Course curriculum" }),
  ).toHaveCount(0);

  await small.getByRole("button", { name: "Expand curriculum menu" }).click();
  const slow = small.getByRole("button", { name: /\b1\. Lesson 1\b/u });
  await slow.click();
  await expect(small).toHaveAccessibleName("Mini player for Lesson 1");
  await slow.click();

  for (let ask = 1; ask <= answers.asked(); ask += 1) answers.release(ask);
  await expectToPlayByItself(page, academy, course, 1);
});

test("a lesson picked on the course's page opens while another one plays in the small player", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    lessons: [{ preview: true }, { preview: true }],
  });
  const row = (lesson: number) =>
    page
      .locator('section[aria-labelledby="cov-curriculum-heading"]')
      .getByRole("link", {
        name: new RegExp(`^${lesson}\\. Lesson ${lesson}\\b`, "u"),
      });
  const small = page.getByRole("complementary", { name: /^Mini player/u });

  await openCoursePage(page, course);
  await page.getByRole("button", { name: "Expand all sections" }).click();
  await row(2).click();
  await expect(page).toHaveURL(/\/lecture-2$/u);
  await expectVideoToPlay(page);
  await minimizeLesson(page);
  await expect(page).toHaveURL(/\/overview$/u);
  await expect(small).toHaveAccessibleName("Mini player for Lesson 2");

  await row(1).click();
  await expect(page).toHaveURL(/\/lecture-1$/u);
  await expect(small).toHaveCount(0);
  await expectToPlayByItself(page, academy, course, 1);

  // The one in the small player, picked there, comes back in full size. Paused,
  // so that it does not end and start the next one meanwhile.
  await pauseVideo(page);
  await minimizeLesson(page);
  await expect(page).toHaveURL(/\/overview$/u);
  await expect(small).toHaveAccessibleName("Mini player for Lesson 1");
  await row(1).click();
  await expect(page).toHaveURL(/\/lecture-1$/u);
  await expect(small).toHaveCount(0);
});

test("a lesson still loading in the small player asks for a login once the learner has signed out", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  const learner = await academy.signedInLearner("signing_out_mid_wait");
  await academy.giveCourse(learner, course);

  // Lesson 3's answer is given to the learner, and arrives after the sign-out.
  let arrives = () => {};
  const signedOut = new Promise<void>((resolve) => (arrives = resolve));
  let given = 0;
  await page.route(/\/lessons\/3\/playback-bootstrap/u, async (route) => {
    const response = await route.fetch();
    if (response.ok()) given += 1;
    await signedOut;
    // The page may be gone by then.
    await route.fulfill({ response }).catch(() => undefined);
  });

  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  const small = await minimizeLesson(page);
  await expect(
    page.getByRole("complementary", { name: "Course curriculum" }),
  ).toHaveCount(0);
  await small.hover();
  await small.getByRole("button", { name: "Next lesson" }).click();
  await expect(small).toHaveAccessibleName("Mini player for Lesson 3");
  await expect.poll(() => given).toBeGreaterThan(0);

  await page
    .getByRole("button", {
      name: new RegExp(`^${learner.displayName}, .*Open profile menu$`, "u"),
    })
    .click();
  await page.getByRole("menuitem", { name: "Logout" }).click();
  const ended = page.waitForResponse((response) =>
    response.url().endsWith("/auth/logout"),
  );
  await page
    .getByRole("dialog", { name: "Sign out?" })
    .getByRole("button", { name: "Sign out" })
    .click();
  await ended;

  arrives();
  await expect(
    small.getByRole("heading", { name: "Log in to dive in" }),
  ).toBeVisible();
  await expectNoVideo(page);
});

test("a lesson whose second ask is turned away still opens with the answer to the first", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let asked = 0;
  let turnedAway = 0;
  await page.route(/\/lessons\/1\/playback-bootstrap/u, async (route) => {
    asked += 1;
    if (asked === 1) {
      await held;
      await route.continue().catch(() => undefined);
      return;
    }
    turnedAway += 1;
    await route.fulfill({
      status: 429,
      headers: {
        "Access-Control-Allow-Origin": new URL(page.url()).origin,
        "Access-Control-Allow-Credentials": "true",
      },
      contentType: "application/json",
      body: JSON.stringify({
        success: false,
        statusCode: 429,
        error: { code: "RATE_LIMITED", message: "Too many requests." },
      }),
    });
  });
  await openLesson(page, course, 1);
  await expect.poll(() => turnedAway, { timeout: 30_000 }).toBeGreaterThan(0);
  // Long enough for the refusal to have been shown.
  await page.waitForTimeout(1_000);
  await expect(page.getByRole("alert")).toHaveCount(0);

  release();
  await expectVideoToPlay(page);
});

test("a video still being prepared says so in the small player also after the connection was gone", async ({
  page,
  context,
  academy,
}) => {
  const course = await academy.createCourse({
    lessons: [{ preview: true, video: "processing" }],
  });
  await openLesson(page, course, 1);
  const words = { name: "Getting this video ready" };
  await expect(page.getByRole("heading", words)).toBeVisible();
  const small = await minimizeLesson(page);
  await expect(
    page.getByRole("complementary", { name: "Course curriculum" }),
  ).toHaveCount(0);
  await expect(small.getByRole("heading", words)).toBeVisible();

  await context.setOffline(true);
  await context.setOffline(false);
  // Long enough for the lesson to have been asked for again.
  await page.waitForTimeout(4_000);
  await expect(small.getByRole("heading", words)).toBeVisible();
});

test("a lesson made small after its page said it is taking a while plays when its answer comes", async ({
  page,
  academy,
}) => {
  // The page says so only after two waits, of two and of ten seconds.
  test.setTimeout(150_000);
  const course = await academy.createCourse({
    lessons: [{ preview: true }, { preview: true }],
  });
  const answers = await holdStartAnswers(page);

  await openLesson(page, course, 2);
  await expectVideoToPlay(page);
  await lessonInList(page, 1).click();
  await expect(
    page
      .getByRole("alert")
      .getByRole("heading", { name: "This is taking a while" }),
  ).toBeVisible({ timeout: 40_000 });
  await minimizeLesson(page);
  await expect(
    page.getByRole("complementary", { name: "Course curriculum" }),
  ).toHaveCount(0);

  for (let ask = 1; ask <= answers.asked(); ask += 1) answers.release(ask);
  await expectToPlayByItself(page, academy, course, 1);
});

test("a lesson whose own code hangs on the way says so, and opens by itself when it arrives", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  // The code that checks the start answer is asked for by the lesson's code;
  // here that one request hangs, as on a connection gone quiet.
  await page.addInitScript(() => {
    const held = window as unknown as {
      codeArrives: Promise<void>;
      releaseCode: () => void;
    };
    held.codeArrives = new Promise((resolve) => {
      held.releaseCode = resolve;
    });
  });
  let codeHeld = false;
  await page.route(/\/videoPlaybackBootstrap\.ts/u, async (route) => {
    const response = await route.fetch();
    const code = await response.text();
    const holding = code.replace(
      /import\((["'][^"']*video-playback[^"']*["'])\)/u,
      "window.codeArrives.then(() => import($1))",
    );
    codeHeld = holding !== code;
    await route.fulfill({ response, body: holding });
  });

  await openLesson(page, course, 1);
  const notice = page.getByRole("alert");
  await expect(
    notice.getByRole("heading", { name: "This is taking a while" }),
  ).toBeVisible({ timeout: 50_000 });
  await expect(notice.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(codeHeld, "the code was held back").toBe(true);

  await page.evaluate(() =>
    (window as unknown as { releaseCode: () => void }).releaseCode(),
  );
  await expect(notice).toHaveCount(0);
  await expectVideoToPlay(page);
});

/** Makes the open lesson small, and gives its small player. */
async function minimizeLesson(page: Page) {
  await page.getByRole("button", { name: "Minimize" }).click();
  const small = page.getByRole("complementary", { name: /^Mini player/u });
  await expect(small).toBeVisible();
  return small;
}

/** The small player plays that lesson: its own video came, and moves. */
async function expectToPlayByItself(
  page: Page,
  academy: Academy,
  course: TestCourse,
  lessonNumber: number,
) {
  await expect
    .poll(
      async () =>
        (await academy.videoFilesRequested(course, lessonNumber)).filter(
          ({ file, status }) => file.endsWith(".m4s") && status === 200,
        ).length,
      { message: `lesson ${lessonNumber}'s video is sent` },
    )
    .toBeGreaterThan(0);
  await expect
    .poll(() => videoSeconds(page), { message: "it plays" })
    .toBeGreaterThan(1);
}

/**
 * Holds every start answer of lesson 1 (of one course, when given) until it is released, by the order it
 * was asked for in (1 is the first).
 */
async function holdStartAnswers(page: Page, courseSlug = "[^/]+") {
  const releases: (() => void)[] = [];
  const ask = new RegExp(`/${courseSlug}/lessons/1/playback-bootstrap`, "u");
  await page.route(ask, async (route) => {
    await new Promise<void>((resolve) => releases.push(resolve));
    // The page may be gone by then.
    await route.continue().catch(() => undefined);
  });
  return {
    asked: () => releases.length,
    release: (ask: number) => releases[ask - 1]?.(),
  };
}

test("a lesson plays on when the page is given another answer for it on the way back from the small player", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse();
  // Each answer's token is about to run out, so the page asks again when it
  // comes back, and each notes another length.
  let answers = 0;
  await page.route(/\/lessons\/1\/playback-bootstrap/u, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    answers += 1;
    body.data.duration = 12 + answers;
    body.data.segmentTokenExpiresAt = Math.floor(Date.now() / 1000) + 50;
    await route.fulfill({ response, json: body });
  });

  await openLesson(page, course, 1);
  await expectVideoToPlay(page, 1);
  // The slowest speed: the short test video is to outlast the way back.
  for (let step = 0; step < 3; step += 1) {
    await page.keyboard.press("Shift+Comma");
  }
  await page.getByRole("button", { name: "Minimize" }).click();
  const small = page.getByRole("complementary", { name: /^Mini player/u });
  await expect(small).toBeVisible();
  // The address changes a moment before the lesson's page is gone; back
  // before that, it was never left and asks for nothing.
  await expect(
    page.getByRole("complementary", { name: "Course curriculum" }),
  ).toHaveCount(0);
  const asked = answers;
  const watched = watchPlaybackFor(page, 20);
  await page.keyboard.press("i");
  await expect(small).toHaveCount(0);

  const { interrupted } = await watched;
  expect(answers, "the lesson was asked for again").toBeGreaterThan(asked);
  expect(interrupted, "moments the video stopped or was back at 0:00").toEqual(
    [],
  );
});

test("a course started with a press plays by itself, also when its page has to be drawn a second time", async ({
  page,
  academy,
}) => {
  const course = await startableCourse(academy);
  // React may throw away a page it has begun to draw and begin again. That
  // happens by chance, so here the first drawing is made to wait once.
  await page.route(/\/useLessonSelectionState\.ts/u, async (route) => {
    const response = await route.fetch();
    const code = await response.text();
    await route.fulfill({
      response,
      body: code.replace(
        "export function useLessonSelectionState(",
        `export function useLessonSelectionState(args) {
          const state = drawnState(args);
          if (!window.drawnAgain) {
            window.drawnAgain = true;
            throw new Promise((resolve) => setTimeout(resolve, 50));
          }
          return state;
        }
        function drawnState(`,
      ),
    });
  });

  // Only the learner's own: the page of all courses shows 24 at first.
  await page.goto("/courses/enrolled");
  await page.getByRole("link", { name: `Start ${course.title}` }).click();
  await expect
    .poll(() => videoSeconds(page), {
      message: "the video plays with no other press",
      timeout: 25_000,
    })
    .toBeGreaterThan(1);
  expect(
    await page.evaluate(() => "drawnAgain" in window),
    "the page was drawn a second time",
  ).toBe(true);
});

test("a course entered from the home page plays by itself, also before the page knows its lesson", async ({
  page,
  academy,
}) => {
  const course = await startableCourse(academy);
  // The answers that name the lesson to carry on with never come.
  let held = 0;
  await page.route(/\/resume-context/u, () => {
    held += 1;
  });
  await page.route(/\/home\/learner(\?|$)/u, (route) => route.abort());

  await page.goto("/");
  await page
    .getByRole("link", { name: `Enter ${course.title}`, exact: true })
    .click();
  expect(held, "the page waits for the lesson").toBeGreaterThan(0);
  await expect
    .poll(() => videoSeconds(page), {
      message: "the video plays with no other press",
      timeout: 25_000,
    })
    .toBeGreaterThan(1);
});

test("a lesson come back to stays paused, right after a press had started it", async ({
  page,
  academy,
}) => {
  const course = await startableCourse(academy);
  // Only the learner's own: the page of all courses shows 24 at first.
  await page.goto("/courses/enrolled");
  // The page's clock stands still: a press still remembered would not have
  // grown too old to count, however long the way back takes here.
  await page.clock.setFixedTime(new Date());
  await page.getByRole("link", { name: `Start ${course.title}` }).click();
  await expect
    .poll(() => videoSeconds(page), { timeout: 25_000 })
    .toBeGreaterThan(0);

  await page.getByRole("button", { name: "Minimize" }).click();
  const small = page.getByRole("complementary", { name: /^Mini player/u });
  await small.hover();
  await small.getByRole("button", { name: "Close", exact: true }).click();
  await expect(small).toHaveCount(0);
  await expect(page).toHaveURL(/\/courses\/enrolled$/u);
  // The address changes a moment before the lesson page is gone.
  await expect(
    page.getByRole("complementary", { name: "Course curriculum" }),
  ).toHaveCount(0);

  await page.evaluate(() => {
    const seen = window as unknown as { startedByItself: boolean };
    seen.startedByItself = false;
    document.addEventListener(
      "play",
      () => {
        seen.startedByItself = true;
      },
      true,
    );
  });
  await page.goForward();
  await expect(
    page.getByRole("button", { name: /elapsed of 0:12/u }),
  ).toBeVisible();
  // Long enough for a video starting by itself to have started.
  await page.waitForTimeout(4_000);
  expect(
    await page.evaluate(
      () => (window as unknown as { startedByItself: boolean }).startedByItself,
    ),
    "the video started by itself",
  ).toBe(false);
});

/** What the lesson's video did in the next `seconds`, looked at all along. */
function watchPlaybackFor(page: Page, seconds: number) {
  return page.evaluate(async (duration) => {
    const interrupted: string[] = [];
    let last = 0;
    const end = performance.now() + duration * 1000;
    while (performance.now() < end) {
      const video = [...document.querySelectorAll("video")].find(
        (element) => element.currentSrc !== "",
      );
      const now = video?.currentTime ?? 0;
      if (!video || video.paused || now < last) {
        interrupted.push(
          `${now.toFixed(1)} s${video?.paused ? ", paused" : ""}`,
        );
      }
      last = Math.max(last, now);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return { interrupted };
  }, seconds);
}

/** A course the learner has, with a title of its own to press Start on. */
async function startableCourse(academy: Academy) {
  const title = `Started Course ${Date.now()}`;
  const course = await academy.createCourse({ title });
  await academy.giveCourse(await academy.signedInLearner(), course);
  return { ...course, title };
}

/** How far the lesson's video has played, in seconds. */
function videoSeconds(page: Page) {
  return page.evaluate(
    () =>
      [...document.querySelectorAll("video")].find(
        (element) => element.currentSrc !== "",
      )?.currentTime ?? 0,
  );
}

/**
 * Whether the lesson's video is meant to be playing (not paused) and its
 * clock has not moved in half a second.
 */
async function videoStandsStill(page: Page) {
  const read = () =>
    page.evaluate(() => {
      const video = [...document.querySelectorAll("video")].find(
        (element) => element.currentSrc !== "",
      );
      return video && !video.paused && !video.ended ? video.currentTime : null;
    });
  const before = await read();
  await page.waitForTimeout(500);
  const after = await read();
  return before !== null && after !== null && after - before < 0.01;
}
