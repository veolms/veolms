/**
 * The discussion open beside the list on the Discussions page stays usable
 * once the list has moved on (another page, a search, or a bookmark taken
 * off): Like, Bookmark and Follow show at once and can be undone.
 */
import type { Page } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, test, type Academy } from "./support/test";

const panel = (page: Page) =>
  page.getByLabel("Discussion details", { exact: true });
const listed = (page: Page) =>
  page.locator("[data-discussion-workspace-page-feed]").getByText(/^Post \d$/u);
const like = (page: Page) =>
  panel(page).getByRole("button", { name: "Like, 0 likes", exact: true });
const unlike = (page: Page) =>
  panel(page).getByRole("button", {
    name: "Remove Like reaction, 1 like",
    exact: true,
  });

/** Presses an entry of the open discussion's own menu. */
async function chooseInPanel(page: Page, name: string) {
  await panel(page)
    .getByRole("button", { name: "More actions for discussion" })
    .click();
  await page.getByRole("menuitem", { name, exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** A learner with "Post 1" to "Post 4", two on a page, "Post 4" open. */
async function openPost(
  page: Page,
  academy: Academy,
  bookmarked: number[] = [],
) {
  const course = await academy.createCourse({ title: "Beside the list" });
  await academy.giveCourse(await academy.signedInLearner("offlist"), course);
  const lessonId = course.lessons[0]!.id;
  for (let number = 1; number <= 4; number += 1) {
    const posted = await page.request.post(
      `${API}/courses/${course.id}/lessons/${lessonId}/threads`,
      {
        data: {
          courseId: course.id,
          lessonId,
          kind: "comment",
          content: `Post ${number}`,
          visibility: "public",
        },
      },
    );
    expect(posted.ok(), await posted.text()).toBe(true);
    if (bookmarked.includes(number)) {
      const { id } = ((await posted.json()) as { data: { id: string } }).data;
      const saved = await page.request.post(`${API}/threads/${id}/bookmark`);
      expect(saved.ok(), await saved.text()).toBe(true);
    }
  }
  await page.addInitScript(() =>
    localStorage.setItem("veolms.discussions.perPage", "2"),
  );
  await page.goto("/discussions/all");
  await expect(listed(page)).toHaveText(["Post 4", "Post 3"], {
    timeout: 60_000,
  });
  await listed(page).first().click();
  await expect(panel(page).getByText("Post 4", { exact: true })).toBeVisible();
}

async function toNextPage(page: Page) {
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(listed(page)).toHaveText(["Post 2", "Post 1"]);
}

test("Like in the panel answers after the list moved to another page", async ({
  page,
  academy,
}) => {
  await openPost(page, academy);
  await toNextPage(page);

  const sent: boolean[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/interactions/likes")) {
      sent.push(request.postDataJSON().desiredLiked);
    }
  });
  await like(page).click();
  await expect(unlike(page)).toHaveAttribute("aria-pressed", "true");
  await unlike(page).click();
  await expect(like(page)).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => sent).toEqual([true, false]);

  // Liked again: the first page's row says the same.
  await like(page).click();
  await expect(unlike(page)).toBeVisible();
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(listed(page)).toHaveText(["Post 4", "Post 3"]);
  await expect(unlike(page)).toBeVisible();
});

test("a refused Like goes back to how it was", async ({ page, academy }) => {
  await openPost(page, academy);
  await toNextPage(page);
  let refuse = () => {};
  const refused = new Promise<void>((resolve) => (refuse = resolve));
  await page.route("**/interactions/likes", async (route) => {
    await refused;
    await route.fulfill({ status: 500, json: { message: "No" } });
  });
  await like(page).click();
  await expect(unlike(page)).toBeVisible();
  refuse();
  await expect(page.getByText("Couldn't update like")).toBeVisible();
  await expect(like(page)).toHaveAttribute("aria-pressed", "false");
});

test("Bookmark and Follow in the panel answer after a search", async ({
  page,
  academy,
}) => {
  await openPost(page, academy);
  await page
    .getByRole("textbox", { name: /^Search discussions/u })
    .fill("Post 1");
  await expect(listed(page)).toHaveCount(1);
  await expect(panel(page).getByText("Post 4", { exact: true })).toBeVisible();

  await chooseInPanel(page, "Bookmark");
  await chooseInPanel(page, "Remove bookmark");
  await chooseInPanel(page, "Bookmark");

  await chooseInPanel(page, "Follow");
  await chooseInPanel(page, "Unfollow");
  await chooseInPanel(page, "Follow");

  await panel(page)
    .getByRole("button", { name: "More actions for discussion" })
    .click();
  for (const name of ["Remove bookmark", "Unfollow"]) {
    await expect(
      page.getByRole("menuitem", { name, exact: true }),
    ).toBeVisible();
  }
});

test("a bookmark taken off in Bookmarks can be put back from the panel", async ({
  page,
  academy,
}) => {
  await openPost(page, academy, [3, 4]);
  // All lists the same two, so it is the answer that tells them apart.
  const bookmarks = page.waitForResponse((response) =>
    response.url().includes("tab=saved"),
  );
  await page.getByRole("tab", { name: "Bookmarks", exact: true }).click();
  await (await bookmarks).finished();
  await expect(listed(page)).toHaveText(["Post 4", "Post 3"]);

  await chooseInPanel(page, "Remove bookmark");
  await expect(listed(page)).toHaveText(["Post 3"]);
  await expect(panel(page).getByText("Post 4", { exact: true })).toBeVisible();
  await chooseInPanel(page, "Bookmark");
  await expect(listed(page)).toHaveText(["Post 4", "Post 3"]);
});
