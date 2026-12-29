/**
 * The Discussions page keeps its search, order, Q&A status, page and open
 * discussion: over a reload, Back from a lesson and between its tabs, and a
 * visit to another section by the menu.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, test, type Academy } from "./support/test";

const search = (page: Page) =>
  page.getByRole("textbox", { name: /^Search discussions/u });
const sort = (page: Page) =>
  page.getByRole("button", {
    name: /^Sort (discussions|questions|comments):/u,
  });
const status = (page: Page) =>
  page.getByRole("button", { name: "Filter discussions by status" });
const currentPage = (page: Page) =>
  page
    .getByRole("navigation", { name: "Pages", exact: true })
    .locator("[aria-current=page]");
const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name, exact: true });
const reply = (page: Page) => page.getByRole("textbox", { name: /Reply to/u });
/** The posts in the list, in its order. */
const listed = (page: Page) =>
  page.locator("[data-discussion-workspace-page-feed]").getByText(/^Post \d$/u);
const names = (page: Page) =>
  Object.fromEntries(new URL(page.url()).searchParams);

async function goToPage(page: Page, number: number) {
  await page
    .getByRole("navigation", { name: "Pages", exact: true })
    .getByRole("button", { name: `Go to page ${number}` })
    .click();
  await expect(currentPage(page)).toHaveText(String(number));
}

async function choose(page: Page, filter: typeof sort, option: string) {
  await filter(page).click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
}

/** A learner with "Post 1" (the oldest) to "Post 6", two on a page. */
async function openWithPosts(
  page: Page,
  academy: Academy,
  kind: "comment" | "question",
) {
  const course = await academy.createCourse({ title: "Remembered" });
  await academy.giveCourse(await academy.signedInLearner("remember"), course);
  const lessonId = course.lessons[0]!.id;
  for (let number = 1; number <= 6; number += 1) {
    const posted = await page.request.post(
      `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
      {
        data: {
          courseId: course.id,
          lessonId,
          kind,
          ...(kind === "question" ? { title: `Question ${number}` } : {}),
          content: `Post ${number}`,
          visibility: "public",
        },
      },
    );
    expect(posted.ok(), await posted.text()).toBe(true);
  }
  await page.addInitScript(() =>
    localStorage.setItem("veolms.discussions.perPage", "2"),
  );
  await page.goto(`/discussions/${kind === "question" ? "q-and-a" : "all"}`);
  await expect(listed(page)).toHaveText(["Post 6", "Post 5"], {
    timeout: 60_000,
  });
  return course;
}

test("a reload keeps the order, the page and the open discussion", async ({
  page,
  academy,
}) => {
  await openWithPosts(page, academy, "comment");
  await choose(page, sort, "Oldest");
  await expect(listed(page)).toHaveText(["Post 1", "Post 2"]);
  await goToPage(page, 3);
  await expect(listed(page)).toHaveText(["Post 5", "Post 6"]);
  await listed(page).first().click();
  await expect(reply(page)).toBeVisible();

  await page.reload();
  await expect(listed(page)).toHaveText(["Post 5", "Post 6"], {
    timeout: 60_000,
  });
  await expect(sort(page)).toHaveAccessibleName(/Oldest/u);
  await expect(currentPage(page)).toHaveText("3");
  await expect(reply(page)).toBeVisible();
});

test("Back from a lesson returns to the searched list, its page and order", async ({
  page,
  academy,
}) => {
  const course = await openWithPosts(page, academy, "comment");
  // Searched with a discussion open beside the list.
  await listed(page).first().click();
  await expect(reply(page)).toBeVisible();
  await search(page).fill("post");
  await expect.poll(() => names(page).q).toBe("post");
  await choose(page, sort, "Oldest");
  // Beside the open discussion the page numbers give way to the arrows.
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(listed(page)).toHaveText(["Post 3", "Post 4"]);
  await listed(page).first().click();
  await expect(reply(page)).toBeVisible();
  const { discussion } = names(page);
  await page.getByTitle("Open lesson").first().click();
  // The lesson has settled on its own address (it opens by its id).
  await page.waitForURL(`**/learn/${course.slug}/**`);

  await page.goBack();
  await expect(listed(page)).toHaveText(["Post 3", "Post 4"]);
  await expect(search(page)).toHaveValue("post");
  await expect(sort(page)).toHaveAccessibleName(/Oldest/u);
  await expect(reply(page)).toBeVisible();
  expect(names(page)).toEqual({
    q: "post",
    sort: "oldest",
    page: "2",
    discussion,
  });
});

test("a new order or search starts on the first page, and clearing puts it all back", async ({
  page,
  academy,
}) => {
  await openWithPosts(page, academy, "comment");
  await goToPage(page, 3);
  await choose(page, sort, "Oldest");
  await expect(listed(page)).toHaveText(["Post 1", "Post 2"]);
  await expect(currentPage(page)).toHaveText("1");
  await goToPage(page, 2);
  await search(page).fill("nothing like it");
  await expect
    .poll(() => names(page))
    .toEqual({
      q: "nothing like it",
      sort: "oldest",
    });
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(search(page)).toHaveValue("");
  await expect(listed(page)).toHaveText(["Post 6", "Post 5"]);
  expect(names(page)).toEqual({});
});

test("Q&A keeps its status and order over a reload, other tabs and the menu", async ({
  page,
  academy,
}) => {
  await openWithPosts(page, academy, "question");
  await choose(page, status, "Unanswered");
  await choose(page, sort, "Oldest");
  await goToPage(page, 2);
  const kept = { status: "unanswered", sort: "oldest", page: "2" };
  const shown = async () => {
    await expect(listed(page)).toHaveText(["Post 3", "Post 4"], {
      timeout: 60_000,
    });
    await expect(status(page)).toHaveText("Unanswered");
    await expect(sort(page)).toHaveAccessibleName(/Oldest/u);
    expect(names(page)).toEqual(kept);
  };
  await page.reload();
  await shown();

  // Another tab has an order of its own; Back brings this one as it was.
  await tab(page, "All").click();
  await expect(page).toHaveURL(/\/discussions\/all$/u);
  await expect(sort(page)).toHaveAccessibleName(/Newest/u);
  await page.goBack();
  await shown();
  // Returning by the tab: the same choices, from the first page.
  await tab(page, "All").click();
  await expect(page).toHaveURL(/\/discussions\/all$/u);
  await tab(page, "Q&A").click();
  await expect
    .poll(() => names(page))
    .toEqual({ status: "unanswered", sort: "oldest" });
  await goToPage(page, 2);

  const menu = (name: string) =>
    page.getByRole("link", { name, exact: true }).first();
  await menu("Courses").click();
  await expect(page).toHaveURL(/\/courses/u);
  await menu("Discussions").click();
  await shown();
});
