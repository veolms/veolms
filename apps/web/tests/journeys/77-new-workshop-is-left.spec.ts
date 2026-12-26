/**
 * A new workshop is made on the server by its first save, while its title is
 * typed. Whoever leaves while that save still runs stays where they went. A
 * title used before is no reason to refuse it.
 */
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

test("leaving a new workshop while it is being saved does not bring you back", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
  let made = false;
  // A slow connection: the first save takes two seconds.
  await page.route(/\/v1\/workshops(\/admin)?$/u, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    const response = await route.fetch();
    made = response.ok();
    return route.fulfill({ response });
  });

  await page.goto("/workshops/new");
  await page.getByLabel(/^Title/u).fill("Left while saving");
  await page.getByRole("link", { name: "Students", exact: true }).click();

  await expect.poll(() => made, { timeout: 30_000 }).toBe(true);
  await expect(page).toHaveURL(/\/students$/u);
  // Being brought back would come just after.
  await page.waitForTimeout(2_000);
  await expect(page).toHaveURL(/\/students$/u);

  // The workshop is kept, as a draft; a search that finds nothing says so.
  await page.goto("/workshops");
  await page.getByRole("tab", { name: /^Workshops/u }).click();
  await page.getByRole("tab", { name: /^Drafts/u }).click();
  await expect(
    page.getByRole("button", { name: "Left while saving" }),
  ).toBeVisible();
  await page.getByRole("searchbox", { name: "Search workshops" }).fill("zzzz");
  await expect(page.getByText('Nothing matches "zzzz"')).toBeVisible();
});

test("closing a list in a new workshop's form is not leaving it", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const course = await academy.createCourse({ title: "Streams for workshops" });
  await academy.signInAsAdmin();
  await page.goto("/workshops/new");
  await page.getByRole("button", { name: /^Who it's for/u }).click();
  await page.getByRole("option", { name: /course's learners/u }).click();
  await page.getByLabel(/^Title/u).fill("For one course");
  await page.getByRole("button", { name: /^Course:/u }).click();
  await page.getByRole("option", { name: course.title }).click();

  // Saved: the panel is now this workshop's own, ready to publish.
  await expect(page).toHaveURL(
    /\/workshops\/[^/]+\/edit\?kind=workshops&status=drafts$/u,
    { timeout: 30_000 },
  );
  await expect(
    page.getByRole("button", { name: /^Publish/u }).first(),
  ).toBeVisible();
});

test("a second workshop with the same title is saved too, at its own address", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
  const title = `Weekly doubts ${Date.now().toString(36)}`;
  const slugs: string[] = [];
  for (let n = 0; n < 2; n++) {
    await page.goto("/workshops/new");
    await page.getByLabel(/^Title/u).fill(title);
    await expect(page).toHaveURL(/\/workshops\/[^/]+\/edit(\?|$)/u, {
      timeout: 30_000,
    });
    const [, id] = /\/workshops\/([^/]+)\/edit/u.exec(page.url())!;
    const saved = await page.request.get(`${API}/workshops/admin/${id}`);
    expect(saved.ok(), await saved.text()).toBe(true);
    slugs.push((await saved.json()).data.slug);
  }
  expect(slugs[1]).toBe(`${slugs[0]}-2`);
});
