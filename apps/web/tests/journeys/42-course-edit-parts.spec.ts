/**
 * The Edit Course page. Its six parts sit in one list; staff move through
 * all of them and leave by the app menu, which shows as icons here.
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./support/test";

function partTab(page: Page, name: string) {
  return page.getByRole("tab", { name, exact: true });
}

test("staff move through all six course parts from the list, then leave by the app menu", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Parts journey",
    status: "draft",
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/basics`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Edit Course" }),
  ).toBeVisible();
  await expect(
    page.getByRole("banner").getByText("Parts journey", { exact: true }),
  ).toBeVisible({ timeout: 60_000 });
  for (const [name, slug, heading] of [
    ["Curriculum", "curriculum", "Curriculum"],
    ["Access Rules", "access-rules", "Access Rules"],
    ["Pricing", "pricing", "Pricing"],
    ["Extras", "extras", "Extras"],
    ["Publish", "publish", "Publish"],
    ["Basics", "basics", "Basics"],
  ] as const) {
    await partTab(page, name).click();
    await expect(page).toHaveURL(
      new RegExp(`/courses/${course.id}/edit/${slug}$`, "u"),
    );
    await expect(
      page.getByRole("heading", { level: 2, name: heading, exact: true }),
    ).toBeVisible();
    await expect(partTab(page, name)).toHaveAttribute("aria-selected", "true");
  }
  await page.getByRole("link", { name: "Orders" }).click();
  await expect(page).toHaveURL(/\/orders/u);
});

test("on a phone-width window the part button opens the list and changes part", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const course = await academy.createCourse({
    title: "Narrow parts",
    status: "draft",
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/basics`);
  await page.getByRole("button", { name: /^Course parts/u }).click();
  await partTab(page, "Pricing").click();
  await expect(page).toHaveURL(new RegExp(`/edit/pricing$`, "u"));
  await expect(
    page.getByRole("heading", { name: "Price details" }),
  ).toBeVisible();
});

test("on a short phone screen every part, Publish too, can be reached in the part list", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 390, height: 390 });
  const course = await academy.createCourse({
    title: "Short screen parts",
    status: "draft",
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/basics`);
  await page
    .getByRole("button", { name: /^Course parts/u })
    .click({ timeout: 60_000 });
  // The list is taller than the sheet: it scrolls, as a person scrolls it,
  // until Publish shows whole.
  await partTab(page, "Basics").hover();
  await page.mouse.wheel(0, 400);
  const publish = partTab(page, "Publish");
  await expect(publish).toBeInViewport({ ratio: 1 });
  await publish.click();
  await expect(page).toHaveURL(new RegExp(`/edit/publish$`, "u"));
  await expect(
    page.getByRole("heading", { level: 2, name: "Publish", exact: true }),
  ).toBeVisible();
});

/**
 * Holds the course's own reads until `release` is called, so the page stays
 * in its first load for as long as the test needs.
 */
async function holdCourseLoad(page: Page, courseId: string) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/v1/courses/${courseId}**`, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
] as const) {
  test(`a part chosen while the course is still loading stays chosen (${width} wide)`, async ({
    page,
    academy,
  }) => {
    await page.setViewportSize({ width, height });
    const course = await academy.createCourse({
      title: "Early click",
      status: "draft",
    });
    await academy.signInAsAdmin();
    const release = await holdCourseLoad(page, course.id);
    await page.goto(`/courses/${course.id}/edit/basics`);
    if (width < 768) {
      await page.getByRole("button", { name: /^Course parts/u }).click();
    }
    await partTab(page, "Pricing").click();
    release();
    await expect(
      page.getByRole("heading", { name: "Price details" }),
    ).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/edit/pricing$`, "u"));
    await expect(
      page.getByRole("banner").getByText("Early click", { exact: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/edit/pricing$`, "u"));
    await expect(
      page.getByRole("heading", { name: "Price details" }),
    ).toBeVisible();
  });
}

test("a new course opens its parts after a title, and Next leads on", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  await page.goto("/courses/create/basics");
  // A cold dev server can take longer than 15 s to show the new page.
  await expect(partTab(page, "Curriculum")).toBeDisabled({ timeout: 60_000 });
  await expect(page.getByText("Add a title first").first()).toBeVisible();
  await page
    .getByRole("textbox", { name: "Course Title" })
    .fill("Brand new course");
  await page.getByRole("textbox", { name: "Course Title" }).blur();
  await expect(partTab(page, "Curriculum")).toBeEnabled();
  await page.getByRole("button", { name: "Next: Curriculum" }).click();
  await expect(page).toHaveURL(/\/edit\/curriculum$/u);
});
