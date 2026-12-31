/**
 * A new workshop is made with "Create draft". Whoever leaves while that still
 * runs is asked first, and then stays where they went. What is typed before
 * is kept over a reload, and nothing is made of it. A title used before is no
 * reason to refuse it.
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
  await page.getByRole("button", { name: "Create draft" }).click();
  await page.getByRole("link", { name: "Students", exact: true }).click();
  const question = page.getByRole("dialog", { name: "Still saving" });
  await question.getByRole("button", { name: "Leave" }).click();

  await expect.poll(() => made, { timeout: 30_000 }).toBe(true);
  await expect(page).toHaveURL(/\/students$/u);
  // Being brought back would come just after.
  await page.waitForTimeout(2_000);
  await expect(page).toHaveURL(/\/students$/u);

  // The workshop is kept, as a draft; a search that finds nothing says so.
  await page.goto("/workshops");
  await page.getByRole("tab", { name: /^Workshops/u }).click();
  await expect(
    page.getByRole("button", { name: "Left while saving" }),
  ).toBeVisible();
  await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
  await page.getByRole("searchbox", { name: "Search workshops" }).fill("zzzz");
  await expect(page.getByText("Nothing found in Workshops")).toBeVisible();
});

for (const [what, address, label, make, post] of [
  [
    "workshop",
    "/workshops/new",
    /^Title/u,
    "Create draft",
    /\/v1\/workshops\/admin$/u,
  ],
  [
    "meeting",
    "/workshops?meeting=new",
    "Name (optional)",
    "Create and get link",
    /\/v1\/meetings$/u,
  ],
] as const)
  for (const width of [1440, 390])
    test(`at ${width}, a new ${what} made in the moment after "Leave" does not open`, async ({
      page,
      academy,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await academy.signInAsAdmin();
      // The page gets the answer when it is told "let-go".
      await page.addInitScript((source) => {
        const send = window.fetch;
        window.fetch = async (url, init) => {
          const response = await send(url, init);
          if (
            init?.method === "POST" &&
            new RegExp(source, "u").test(String(url))
          )
            await new Promise((resolve) => {
              document.addEventListener("let-go", resolve, { once: true });
              document.documentElement.dataset.held = "";
            });
          return response;
        };
      }, post.source);
      await page.goto(address);
      await page.getByLabel(label).fill("Made as it was left");
      await page.getByRole("button", { name: make }).click();
      await expect(page.locator("[data-held]")).toBeAttached();
      await page.getByRole("button", { name: "Close panel" }).click();
      const question = page.getByRole("dialog", { name: "Still saving" });
      await expect(question).toBeVisible();
      // It comes just after the question's own step back.
      await page.evaluate(() =>
        window.addEventListener(
          "popstate",
          () =>
            window.setTimeout(
              () => document.dispatchEvent(new Event("let-go")),
              10,
            ),
          { once: true, capture: true },
        ),
      );
      await question.getByRole("button", { name: "Leave" }).click();
      // Being brought back would come just after.
      await page.waitForTimeout(3_000);
      await expect(
        page.getByRole("button", { name: "Close panel" }),
      ).toHaveCount(0);
      await expect(page).toHaveURL(
        (url) =>
          url.pathname === "/workshops" && !url.searchParams.has("meeting"),
      );
    });

test("a title typed for a new workshop is there after a reload, and nothing is made of it before Create draft", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
  const name = `Only typed ${Date.now().toString(36)}`;
  const found = async () => {
    const list = await page.request.get(
      `${API}/workshops/admin/timeline?kind=workshop&search=${encodeURIComponent(name)}`,
    );
    expect(list.ok(), await list.text()).toBe(true);
    return (await list.json()).data.items.length as number;
  };
  await page.goto("/workshops/new");
  const title = page.getByLabel(/^Title/u);
  await title.fill(name);
  // Longer than the pause after which it was once saved by itself.
  await page.waitForTimeout(3_000);
  await page.reload();
  await expect(title).toHaveValue(name);
  expect(await found()).toBe(0);
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect.poll(found, { timeout: 30_000 }).toBe(1);
});

test("closing a list in a new workshop's form is not leaving it", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const course = await academy.createCourse({
    title: `Streams for workshops ${Date.now().toString(36)}`,
  });
  await academy.signInAsAdmin();
  await page.goto("/workshops/new");
  await page.getByLabel(/^Title/u).fill("For one course");
  await page.getByRole("button", { name: /^Who it's for/u }).click();
  await page.getByRole("option", { name: course.title }).click();
  await page.getByRole("button", { name: "Create draft" }).click();

  // Saved: the panel is now this workshop's own, ready to publish.
  await expect(page).toHaveURL(/\/workshops\/[^/]+\/edit\?kind=workshops$/u, {
    timeout: 30_000,
  });
  await expect(
    page.getByRole("button", { name: /^Publish/u }).first(),
  ).toBeVisible();
  await expect(page.getByText(`Learners of ${course.title}`)).toBeVisible();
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
    await page.getByRole("button", { name: "Create draft" }).click();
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
