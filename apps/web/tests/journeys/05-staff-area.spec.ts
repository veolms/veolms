/**
 * The staff area (Orders, Students, Analytics, Coupons, Platform, Team):
 * open to the administrator, closed to learners and visitors. The API
 * refuses their requests as well (see apps/api/test/flows); these tests
 * check what the screens do about it.
 */
import type { Page } from "@playwright/test";

import { WEB_URL } from "./support/ports";
import {
  expect,
  openCoursePage,
  openSecondBrowser,
  test,
} from "./support/test";

/** Staff pages and the heading each one opens with. */
const STAFF_PAGES = [
  { path: "/orders", heading: "Orders" },
  { path: "/students", heading: "Students" },
  { path: "/analytics", heading: "Analytics" },
  { path: "/coupons", heading: "Coupons" },
  { path: "/platform", heading: "Platform" },
  { path: "/team", heading: "Team" },
];

function sidebar(page: Page) {
  return page.getByRole("complementary", { name: /navigation$/u });
}

test("a learner has no staff menu, and staff pages send them home or say access denied", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("snoop");

  await page.goto("/");
  await expect(sidebar(page)).toHaveAccessibleName("Student navigation");
  for (const { heading } of STAFF_PAGES) {
    await expect(
      sidebar(page).getByRole("link", { name: heading, exact: true }),
    ).toHaveCount(0);
  }

  for (const path of ["/students", "/analytics", "/coupons", "/platform"]) {
    await page.goto(path);
    await expect(page, `${path} sends the learner home`).toHaveURL(
      `${WEB_URL}/`,
    );
  }

  await page.goto("/team");
  await expect(page.getByText("Access denied")).toBeVisible();

  // "Orders" for a learner is their own purchases, never the academy's.
  await page.goto("/orders");
  await expect(
    page.getByRole("main", { name: "Purchase History" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true }),
  ).toHaveCount(0);
});

test("an instructor who manages lesson videos but no platform setting sees Platform with only Media processing profiles and workers, to look at", async ({
  page,
  academy,
}) => {
  const instructor = await academy.createTeamMember("instructor", [
    "lesson.video.update",
  ]);
  await academy.signInAs(instructor);

  // A team member opens in the student view and switches to the team's
  // from their profile menu.
  await page.goto("/");
  await sidebar(page)
    .getByRole("button", { name: new RegExp(instructor.displayName, "u") })
    .click();
  await page.getByRole("menuitemradio", { name: "Team" }).click();
  await expect(sidebar(page)).toHaveAccessibleName("Creator navigation");

  // Platform is in their menu, and opens on Media processing, the only
  // part they may see.
  const platformLink = sidebar(page).getByRole("link", {
    name: "Platform",
    exact: true,
  });
  await expect(platformLink).toBeVisible();
  await platformLink.click();
  await expect(page).toHaveURL(/\/platform(\/|$)/u);
  await expect(
    page.getByRole("tab", { name: "Media processing", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "Appearance" })).toHaveCount(0);

  // In it, the profiles and the workers; the site's processing settings
  // are not shown to them.
  await expect(
    page.getByRole("heading", { name: "Transcoding profiles", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Media workers", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Video processing", exact: true }),
  ).toHaveCount(0);

  // They can look at a profile, never change it.
  await expect(
    page.getByRole("button", { name: /^More actions for / }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "View Camera" }).click();
  await expect(
    page.getByText("Only administrators can change transcoding profiles."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save profile" })).toHaveCount(
    0,
  );

  // A link to the settings they may not see opens what they may.
  await page.goto("/platform/video");
  await expect(
    page.getByRole("heading", { name: "Transcoding profiles", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Video processing", exact: true }),
  ).toHaveCount(0);
});

test("a visitor opening a staff page is asked to sign in, and lands on it once the administrator signs in", async ({
  page,
  academy,
}) => {
  await page.goto("/platform");

  // Not shown the page: the sign-in window opens, remembering where to go.
  const signIn = page.getByRole("dialog");
  await expect(signIn.getByRole("textbox", { name: "Email" })).toBeVisible();
  await expect(page).toHaveURL(/returnTo=%2Fplatform/u);
  await expect(
    page.getByRole("heading", { name: "Platform", exact: true }),
  ).toHaveCount(0);

  await signIn.getByRole("textbox", { name: "Email" }).fill("admin@flow.test");
  await signIn.getByRole("button", { name: "Continue with email" }).click();
  // Read the code once the email has gone out, not an older one.
  await expect(
    signIn.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Verification code" })
    .fill(await academy.emailedCode("admin@flow.test"));

  await expect(page).toHaveURL(`${WEB_URL}/platform`);
  await expect(
    page.getByRole("heading", { name: "Platform", exact: true }),
  ).toBeVisible();
});

test("the administrator has the staff menu, and every staff page opens", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();

  await page.goto("/");
  await expect(sidebar(page)).toHaveAccessibleName("Creator navigation");
  for (const { path, heading } of STAFF_PAGES) {
    const link = sidebar(page).getByRole("link", {
      name: heading,
      exact: true,
    });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", path);
  }

  for (const { path, heading } of STAFF_PAGES) {
    await page.goto(path);
    await expect(page, `${path} stays open`).toHaveURL(`${WEB_URL}${path}`);
    await expect(
      page.getByRole("heading", { name: heading, exact: true }).first(),
    ).toBeVisible();
  }
});

test("a learner's purchase shows in the administrator's Orders, and the learner in Students", async ({
  page,
  academy,
  browser,
}) => {
  const course = await academy.createCourse({
    title: "Python for Data",
    price: 1499,
  });
  const learner = await academy.signedInLearner("customer");

  // The learner buys the course.
  await openCoursePage(page, course);
  await page.getByRole("button", { name: "Pay Now" }).click();
  const paymentWindow = page.getByRole("dialog", { name: "Payment window" });
  await paymentWindow.getByRole("button", { name: "Pay" }).click();
  await expect(page).toHaveURL(new RegExp(`/learn/${course.slug}/`, "u"));

  // The administrator, in their own browser.
  const admin = await openSecondBrowser(browser, await academy.adminSession());
  try {
    await admin.page.goto("/orders");
    const orders = admin.page.getByRole("main", { name: "Orders" });
    await expect(orders).toContainText("Python for Data");
    await expect(orders).toContainText("₹1,499");

    await admin.page.goto("/students");
    const students = admin.page.getByRole("main", { name: "Students List" });
    await expect(students).toContainText(learner.displayName);
    await expect(students).toContainText(learner.email);
  } finally {
    await admin.context.close();
  }
});

test("an administrator opens a lesson and moves between course editing steps", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Editing journey",
    status: "draft",
    lessons: [{ title: "First lesson", video: "none" }],
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/curriculum`);

  await expect(
    page.getByRole("heading", { name: "Edit Course" }),
  ).toBeVisible();
  const expandSection = page.getByRole("button", { name: "Expand section" });
  if (await expandSection.count()) await expandSection.first().click();
  // The curriculum row shows the lesson's number before its title
  // ("1. First lesson"), so the title is matched inside the row's text.
  await expect(page.getByText("First lesson").first()).toBeVisible();
  await page
    .getByRole("button", { name: "Expand lesson editor" })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: "Collapse lesson editor" }).first(),
  ).toBeVisible();
  await expect(page).toHaveURL(
    new RegExp(`lessonId=${course.lessons[0]!.id}`, "u"),
  );

  await page.getByRole("tab", { name: "Pricing", exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/pricing`, "u"),
  );
  await expect(
    page.getByRole("heading", { name: "Price details" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Basics", exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(`/courses/${course.id}/edit/basics`, "u"),
  );
  await expect(page.getByRole("textbox", { name: "Course Title" })).toHaveValue(
    "Editing journey",
  );
});
