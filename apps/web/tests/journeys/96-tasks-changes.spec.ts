/**
 * Changing tasks on a slow line: two quick changes are kept in the order they
 * were chosen, Undo goes back one of them, and a new task left before the
 * answer is made once.
 */
import type { Page, Route } from "@playwright/test";

import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

/** Holds the next request of this kind until it is let go. */
async function holdNext(page: Page, url: RegExp, method: string) {
  let go!: (answer: (route: Route) => Promise<void>) => void;
  const released = new Promise<(route: Route) => Promise<void>>(
    (resolve) => (go = resolve),
  );
  let taken = false;
  await page.route(url, async (route) => {
    if (taken || route.request().method() !== method) return route.fallback();
    taken = true;
    await (
      await released
    )(route);
  });
  return {
    pass: () => go((route) => route.continue()),
    refuse: () =>
      go((route) =>
        route.fulfill({
          status: 500,
          json: { success: false, error: { message: "Not now" } },
        }),
      ),
  };
}

test("two quick changes are saved as chosen, and Undo goes back one", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const title = `quick ${Date.now().toString(36)}`;
  const made = await page.request.post(`${API}/tasks`, { data: { title } });
  const id = (await made.json()).data.task.id as string;
  const saved = async () =>
    (await (await page.request.get(`${API}/tasks/${id}`)).json()).data.task
      .status as string;

  await page.goto(`/tasks?q=${encodeURIComponent(title)}`);
  const status = page
    .getByRole("listitem")
    .filter({ hasText: title })
    .getByRole("button", { name: /^Status: /u });
  const slow = await holdNext(page, /\/v1\/tasks\/\d+$/u, "PATCH");
  let answered = 0;
  page.on("response", (response) => {
    if (response.request().method() === "PATCH") answered++;
  });
  await status.click({ timeout: 60_000 });
  await page.getByRole("menuitem", { name: "Doing" }).click();
  await status.click();
  await page.getByRole("menuitem", { name: "Done" }).click();
  slow.pass();
  // Both answered, whatever order they were sent in.
  await expect.poll(() => answered).toBe(2);
  expect(await saved()).toBe("done");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(saved).toBe("doing");
});

test("a new task left before the answer is made once, and kept if refused", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const title = `once ${Date.now().toString(36)}`;
  await page.goto("/tasks");
  const open = () => page.getByRole("button", { name: "New task" }).click();
  const field = page.getByRole("textbox", { name: "Title" });
  const close = page.getByRole("button", { name: "Close panel" });
  const send = async () => {
    await page.getByRole("button", { name: "Create task" }).click();
    await close.click();
    await expect(field).toHaveCount(0);
  };

  await test.step("refused: the words wait for another try", async () => {
    const slow = await holdNext(page, /\/v1\/tasks$/u, "POST");
    await open();
    await field.fill(title);
    await send();
    slow.refuse();
    await expect(async () => {
      await open();
      await expect(field).toHaveValue(title, { timeout: 1000 });
    }).toPass();
  });

  await test.step("sent: the form is empty, also before the answer", async () => {
    const slow = await holdNext(page, /\/v1\/tasks$/u, "POST");
    await send();
    await open();
    await expect(field).toHaveValue("");
    slow.pass();
    await expect(
      page.getByRole("button", { name: title, exact: true }),
    ).toHaveCount(1);
    await expect(field).toHaveValue("");
  });
});
