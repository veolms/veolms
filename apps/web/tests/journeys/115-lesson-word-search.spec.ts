/**
 * A learner types what they remember the teacher saying, sees the lessons
 * where it was said, and opens one at that moment. The subtitles are made up here.
 */
import {
  expect,
  expectVideoToPlay,
  openLesson,
  test,
  videoPosition,
} from "./support/test";
import type { Academy } from "./support/test";

async function courseWithSubtitles(academy: Academy, title: string) {
  const course = await academy.createCourse({
    title,
    lessons: [
      { title: "Welcome", preview: true },
      { title: "Effects in React" },
      { title: "Express server" },
    ],
  });
  await academy.addSubtitles(course, 1, [[1, "Is course mein hum React."]]);
  await academy.addSubtitles(
    course,
    2,
    [
      [4, "Ab React.useEffect dekhte hain, aur iska"],
      [8, "cleanup kaise karte hain?"],
    ],
    "hi-Latn",
  );
  await academy.addSubtitles(course, 3, [[2, "Open app.js and start it."]]);
  return course;
}

test("a learner finds the lesson where something was said, and opens it", async ({
  page,
  academy,
}) => {
  const course = await courseWithSubtitles(academy, "Said in lessons");
  const learner = await academy.signedInLearner("spoken");
  await academy.giveCourse(learner, course);
  await openLesson(page, course, 1);

  const lessons = page.getByRole("complementary", {
    name: "Course curriculum",
  });
  await lessons.getByRole("button", { name: "Search lessons" }).click();
  const box = lessons.getByRole("searchbox", { name: "Search lessons" });
  await box.fill("useEffect cleanup");

  const spoken = lessons.getByRole("region", { name: "Spoken in lessons" });
  await expect(spoken.getByText("Effects in React")).toBeVisible();
  const moment = spoken.getByRole("button", { name: /cleanup kaise karte/u });
  await expect(moment).toHaveCount(1);
  await expect(moment).toContainText("00:04");

  await moment.click();
  await expect(page).toHaveURL(/\/lecture-2(?:[?#]|$)/u);
  await expect(
    page.getByRole("region", {
      name: "Lesson video player for Effects in React",
    }),
  ).toBeVisible();
  await expectVideoToPlay(page, 4);

  // In the lesson that is open, the video goes there itself.
  await box.fill("dekhte");
  const earlier = await videoPosition(page);
  await spoken.getByRole("button", { name: /dekhte/u }).click();
  await expect.poll(() => videoPosition(page)).toBeLessThan(earlier + 1);
  await expectVideoToPlay(page, 4);

  // What is said nowhere is said to be found nowhere.
  await box.fill("kubernetes");
  await expect(lessons.getByText(/No lessons match/u)).toBeVisible();
  await expect(spoken).toHaveCount(0);
});

test("a learner without the course is not shown what its locked lessons say", async ({
  page,
  academy,
}) => {
  const course = await courseWithSubtitles(academy, "Said behind the lock");
  await academy.signedInLearner("spoken_locked");
  await openLesson(page, course, 1);

  const lessons = page.getByRole("complementary", {
    name: "Course curriculum",
  });
  await lessons.getByRole("button", { name: "Search lessons" }).click();
  const box = lessons.getByRole("searchbox", { name: "Search lessons" });
  await box.fill("hum");
  const spoken = lessons.getByRole("region", { name: "Spoken in lessons" });
  await expect(
    spoken.getByRole("button", { name: /Is course/u }),
  ).toBeVisible();

  await box.fill("cleanup");
  await expect(lessons.getByText(/No lessons match/u)).toBeVisible();
  await expect(spoken).toHaveCount(0);
});
