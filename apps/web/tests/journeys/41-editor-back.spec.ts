/**
 * Back in the two editors returns to where the editor was opened from.
 * From a lesson on the lesson page, Edit lesson's Back goes to that same
 * lesson, also after moving to another part. From the course page, Edit
 * course's Back goes to the course page, also after moving to another part.
 * Opened from its address, Edit lesson's Back goes to Edit course and Edit
 * course's Back goes to the course list. On a phone, Back after choosing a
 * part in the parts sheet still returns to the course page.
 */
import {
  expect,
  lessonInList,
  openCoursePage,
  openLesson,
  test,
} from "./support/test";

test("Edit lesson opened from a lesson goes Back to that lesson", async ({
  page,
  academy,
}) => {
  // The lesson page, then the Edit lesson page, are each built on first use.
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const lesson = course.lessons[1]!;
  await academy.signInAsAdmin();

  await openLesson(page, course, 2);
  await lessonInList(page, 2).hover({ timeout: 90_000 });
  await page
    .getByRole("button", { name: "More for Lesson 2", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Edit lesson" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/lessons/${lesson.id}`, "u"),
    { timeout: 60_000 },
  );

  // Another part, then Back.
  await page
    .getByRole("navigation", { name: "Lesson parts" })
    .getByRole("button", { name: /^Description/u })
    .click({ timeout: 90_000 });
  await expect(page).toHaveURL(/part=description/u);
  await page.getByRole("link", { name: "Back to the lesson" }).click();

  await expect(page).toHaveURL(
    new RegExp(`/learn/${course.slug}/lecture-2$`, "u"),
    { timeout: 60_000 },
  );
});

test("Edit course opened from the course page goes Back to it", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  await academy.signInAsAdmin();

  await openCoursePage(page, course);
  // The Curriculum band's "Edit course" (the price card's "Edit" opens the
  // same page).
  await page
    .getByRole("button", { name: "Edit course: Curriculum", exact: true })
    .click({ timeout: 90_000 });
  await expect(page).toHaveURL(new RegExp(`/courses/${course.id}/edit/`, "u"), {
    timeout: 60_000,
  });

  // Once the course has loaded (its name in the top bar), another part,
  // then Back.
  await expect(
    page.getByRole("banner").getByText(course.title, { exact: true }),
  ).toBeVisible({ timeout: 90_000 });
  await page
    .getByRole("tab", { name: "Pricing", exact: true })
    .click({ timeout: 90_000 });
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/pricing`, "u"),
  );
  await page.getByRole("link", { name: "Back to the course page" }).click();

  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.slug}/overview$`, "u"),
    { timeout: 60_000 },
  );
});

test("on a phone, Back after choosing a part in the parts sheet still returns to the course page", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const course = await academy.createCourse();
  await academy.signInAsAdmin();

  await openCoursePage(page, course);
  await page
    .getByRole("button", { name: "Edit course: Curriculum", exact: true })
    .click({ timeout: 90_000 });
  await expect(page).toHaveURL(new RegExp(`/courses/${course.id}/edit/`, "u"), {
    timeout: 60_000,
  });

  // The parts sit behind one button on a phone: open the sheet, pick one.
  await page
    .getByRole("button", { name: /^Course parts/u })
    .click({ timeout: 90_000 });
  await page
    .getByRole("dialog", { name: "Course parts" })
    .getByRole("tab", { name: "Pricing", exact: true })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/pricing`, "u"),
  );

  // One press of Back returns to where the editor was opened from, not to
  // the editor's first page.
  await page.getByRole("link", { name: "Back to the course page" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.slug}/overview$`, "u"),
    { timeout: 60_000 },
  );
});

test("an editor opened from its address goes Back to the one above it", async ({
  page,
  academy,
}) => {
  test.setTimeout(240_000);
  const course = await academy.createCourse();
  const lesson = course.lessons[0]!;
  await academy.signInAsAdmin();

  // Edit lesson goes Back to Edit course.
  await page.goto(`/courses/${course.id}/edit/lessons/${lesson.id}`);
  await page
    .getByRole("link", { name: "Back to Edit course" })
    .click({ timeout: 90_000 });
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/curriculum`, "u"),
    { timeout: 60_000 },
  );

  // Edit course goes Back to the course list.
  await page.goto(`/courses/${course.id}/edit/basics`);
  await page
    .getByRole("link", { name: "Back to Courses" })
    .click({ timeout: 90_000 });
  await expect(page).toHaveURL(/\/courses$/u, { timeout: 60_000 });
});
