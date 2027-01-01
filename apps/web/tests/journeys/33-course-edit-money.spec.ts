/**
 * Money on the Edit Course page. On a published course a new price waits
 * for "Save price": leaving the part, Preview and Unpublish never send it.
 */
import type { ElementHandle, Locator, Page } from "@playwright/test";

import {
  expect,
  openCoursePage,
  openSecondBrowser,
  test,
} from "./support/test";

function partTab(page: Page, name: string) {
  return page.getByRole("tab", { name, exact: true });
}

/** The top bar's save words. */
function saveState(page: Page, words: string) {
  return page
    .getByRole("status", { name: "Save state" })
    .getByText(words, { exact: true });
}

test("a new price on a published course waits for Save price", async ({
  page,
  academy,
  browser,
}) => {
  const course = await academy.createCourse({
    title: "Priced course",
    status: "published",
    pricing: "paid",
    price: 4999,
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/pricing`);
  const selling = page.getByRole("textbox", { name: "Selling price" });
  await selling.fill("3999");
  await expect(
    page.getByText("Price changed from ₹4,999 to ₹3,999."),
  ).toBeVisible();
  await expect(saveState(page, "1 change waiting for you")).toBeVisible();
  await partTab(page, "Basics").click();
  await partTab(page, "Pricing").click();
  await page.getByRole("button", { name: "Preview as learner" }).click();
  await page.keyboard.press("Escape");

  const learner = await openSecondBrowser(
    browser,
    await academy.createLearner(),
  );
  await openCoursePage(learner.page, course);
  await expect(learner.page.getByText("₹4,999").first()).toBeVisible();

  await page.getByRole("button", { name: "Save price" }).click();
  await expect(saveState(page, "All saved")).toBeVisible();
  await learner.page.reload();
  await expect(
    learner.page.getByText("₹3,999").filter({ visible: true }).first(),
  ).toBeVisible();

  await selling.fill("2999");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(selling).toHaveValue("3999");

  // Unpublishing with a new price waiting does not send it, nor drop it.
  await selling.fill("2999");
  await expect(saveState(page, "1 change waiting for you")).toBeVisible();
  await partTab(page, "Publish").click();
  await page.getByRole("button", { name: "Unpublish", exact: true }).click();
  await page.getByRole("button", { name: "Hold to Unpublish" }).focus();
  await page.keyboard.down("Enter");
  await expect(
    page.getByRole("banner").getByText("Draft", { exact: true }),
  ).toBeVisible();
  await page.keyboard.up("Enter");
  await partTab(page, "Pricing").click();
  await expect(
    page.getByText("Price changed from ₹3,999 to ₹2,999."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save price" })).toBeVisible();

  // Reloading with a change waiting asks first; after it the waiting price
  // is offered back, and Discard shows the price that was saved.
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(
    page.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  // It asks first: the kept words can't be brought back.
  await page
    .getByRole("dialog", { name: "Discard your unsaved changes?" })
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Selling price" }),
  ).toHaveValue("3999");
  await learner.context.close();
});

test("a price typed again right after Undo is not called saved", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Priced again course",
    status: "published",
    pricing: "paid",
    price: 4999,
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/pricing`);
  const selling = page.getByRole("textbox", { name: "Selling price" });
  await selling.fill("3999");
  await expect(saveState(page, "1 change waiting for you")).toBeVisible();

  // Types again in the frame the old words are gone from sight, where
  // "All saved" used to come in and stay.
  await page.evaluate(
    async ({ box, words, undo }) => {
      undo!.click();
      const oldWordsShown = () => {
        const shown = words!.firstElementChild!;
        return (
          shown.textContent!.startsWith("1 change") &&
          getComputedStyle(shown).opacity !== "0"
        );
      };
      while (oldWordsShown()) await new Promise(requestAnimationFrame);
      box!.focus();
      box!.select();
      document.execCommand("insertText", false, "2999");
    },
    {
      box: (await selling.elementHandle()) as ElementHandle<HTMLInputElement>,
      words: await page
        .getByRole("status", { name: "Save state" })
        .elementHandle(),
      undo: (await page
        .getByRole("button", { name: "Undo" })
        .elementHandle()) as ElementHandle<HTMLElement>,
    },
  );
  await expect(selling).toHaveValue("2999");
  await expect(saveState(page, "1 change waiting for you")).toBeVisible();
  await expect(saveState(page, "All saved")).toHaveCount(0);
});

test("a price typed after Undo, with the cursor out of its box, opens no other page", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Typed after Undo",
    status: "published",
    pricing: "paid",
    price: 4999,
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/pricing`);
  await page.getByRole("textbox", { name: "Selling price" }).fill("3999");
  await page.getByRole("button", { name: "Undo" }).click();
  await page.keyboard.type("2999", { delay: 100 });
  // The menu's number keys open a page a moment later.
  await page.waitForTimeout(1_000);
  await expect(page).toHaveURL(/\/edit\/pricing$/u);

  // On the currency's box a number is the list's, not the menu's.
  await page.getByRole("combobox", { name: /Currency/u }).focus();
  await page.waitForTimeout(2_500);
  await page.keyboard.press("2");
  await page.waitForTimeout(1_000);
  await expect(page).toHaveURL(/\/edit\/pricing$/u);

  // Two quiet seconds later the menu has its number keys again.
  await page.getByRole("textbox", { name: "Selling price" }).focus();
  await page.getByRole("heading", { name: "Pricing", exact: true }).click();
  await page.waitForTimeout(2_500);
  await page.keyboard.press("2");
  await expect(page).toHaveURL(/\/courses$/u);
});

/**
 * Runs `change` on `control` in the few milliseconds between a redraw of the page and the
 * work React does after it, where a slow computer can take the next key or
 * click. The redraw is the list of categories arriving, held until then.
 */
async function changeRightAfterRedraw(
  page: Page,
  path: string,
  control: Locator,
  change: (control: HTMLInputElement) => void,
) {
  await page.addInitScript(`window.changeNow = ${change.toString()};`);
  await page.addInitScript(() => {
    const view = window as unknown as {
      changeNow(control: HTMLInputElement): void;
      control?: HTMLInputElement;
      __REACT_DEVTOOLS_GLOBAL_HOOK__: object;
    };
    // React calls this at each redraw, before the work that follows it.
    view.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      renderers: new Map(),
      supportsFiber: true,
      checkDCE() {},
      inject: () => 1,
      onScheduleFiberRoot() {},
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      onCommitFiberRoot() {
        const { control } = view;
        if (!control) return;
        view.control = undefined;
        const next = new MessageChannel();
        next.port1.onmessage = () => view.changeNow(control);
        next.port2.postMessage(null);
        // Long enough that React lets the browser go first.
        const until = performance.now() + 30;
        while (performance.now() < until);
      },
    };
  });
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/v1\/categories$/u, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(path);
  await expect(saveState(page, "All saved")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1_500);
  // From here on, the next redraw runs the change.
  await control.evaluate((element) => {
    (window as unknown as { control: Element }).control = element;
  });
  answer();
}

test("a price typed right as the page redraws still waits for Save price", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Redrawn price",
    status: "published",
    pricing: "paid",
    price: 4999,
  });
  await academy.signInAsAdmin();
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().endsWith("/pricing"))
      sent.push(request.method());
  });
  const selling = page.getByRole("textbox", { name: "Selling price" });
  await changeRightAfterRedraw(
    page,
    `/courses/${course.id}/edit/pricing`,
    selling,
    (box) => {
      box.focus();
      box.select();
      document.execCommand("insertText", false, "3999");
    },
  );
  await expect(selling).toHaveValue("3999");
  // Leaving the box sends nothing either.
  await selling.blur();
  await expect(
    page.getByText("Price changed from ₹4,999 to ₹3,999."),
  ).toBeVisible();
  await expect(saveState(page, "1 change waiting for you")).toBeVisible();
  expect(sent).toEqual([]);

  await page.getByRole("button", { name: "Save price" }).click();
  await expect(saveState(page, "All saved")).toBeVisible();
  await expect.poll(() => sent.length).toBe(1);
});

test("an access length chosen right as the page redraws still waits for Save access", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Redrawn access",
    status: "published",
  });
  await academy.signInAsAdmin();
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/access-rules"))
      sent.push(request.method());
  });
  await changeRightAfterRedraw(
    page,
    `/courses/${course.id}/edit/access-rules`,
    page.getByRole("radio", { name: /Fixed time/u }),
    (choice) => choice.click(),
  );
  const length = page.getByRole("spinbutton", { name: "How long" });
  await expect(length).toBeVisible();
  // Going through the length sends nothing either.
  await length.focus();
  await length.blur();
  await expect(page.getByRole("button", { name: "Save access" })).toBeVisible();
  await expect(saveState(page, "1 change waiting for you")).toBeVisible();
  expect(sent).toEqual([]);
});

test("a wrong price says why and is not saved", async ({ page, academy }) => {
  const course = await academy.createCourse({
    title: "Wrong price",
    status: "draft",
    pricing: "paid",
    price: 4999,
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/pricing`);
  await page.getByRole("textbox", { name: "Original price" }).fill("9999");
  await page.getByRole("textbox", { name: "Selling price" }).fill("12000");
  await expect(
    page.getByText("Sale price cannot be greater than original price."),
  ).toBeVisible();
  // The typed price is kept on this computer and offered back; Discard
  // puts the saved one back.
  await page.reload();
  await expect(
    page.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible();
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  // It asks first: the kept words can't be brought back.
  await page
    .getByRole("dialog", { name: "Discard your unsaved changes?" })
    .getByRole("button", { name: "Discard", exact: true })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Selling price" }),
  ).toHaveValue("4999");
});

test("a price typed while a slow disk is still busy is offered back after a reload", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Slow disk price",
    status: "draft",
    pricing: "paid",
    price: 4999,
  });
  // A disk that takes ten seconds over each write the page waits for.
  await page.addInitScript(() => {
    const begin = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, options) {
      const transaction = begin.call(this, stores, mode, options);
      if (
        this.name === "veolms-editor-drafts" &&
        options?.durability === "strict"
      ) {
        document.documentElement.dataset.diskBusy = "true";
        const store = transaction.objectStore(transaction.objectStoreNames[0]!);
        const until = Date.now() + 10_000;
        const busy = () => {
          if (Date.now() < until) store.count().onsuccess = busy;
        };
        busy();
      }
      return transaction;
    };
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/pricing`);
  await page.getByRole("textbox", { name: "Original price" }).fill("9999");
  await page.waitForFunction(
    () => document.documentElement.dataset.diskBusy === "true",
  );
  await page.getByRole("textbox", { name: "Selling price" }).fill("12000");
  await expect(
    page.getByText("Sale price cannot be greater than original price."),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText(/Restored your unsaved changes from/u),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Selling price" }),
  ).toHaveValue("12000");
});

test("fixed access of 30 days stays 30 days", async ({ page, academy }) => {
  const course = await academy.createCourse({
    title: "Thirty days",
    status: "draft",
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/access-rules`);
  await page.getByRole("radio", { name: /Fixed time/u }).click();
  await page.getByRole("spinbutton", { name: "How long" }).fill("30");
  await expect(saveState(page, "All saved")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("spinbutton", { name: "How long" })).toHaveValue(
    "30",
  );
  await expect(page.getByRole("combobox", { name: "Unit" })).toHaveText(
    /Days/u,
  );
});

test("a partial access price being typed survives closing and opening its row", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Partial price kept",
    status: "draft",
    pricing: "paid",
    price: 2999,
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/pricing`);
  const row = page.getByRole("button", { name: /^Partial access/u });
  await row.click({ timeout: 60_000 });
  await page.getByRole("button", { name: "Add partial access" }).click();
  // The partial access price, not the course's own (both are "Selling
  // price"): found inside the Partial access row's own body.
  const body = page.locator(
    `[id="${await row.getAttribute("aria-controls")}"]`,
  );
  const price = body.getByLabel(/^Selling price/u);
  await price.fill("1499");
  // Closed and opened again before Save: the price is still there.
  await row.click();
  await expect(price).toBeHidden();
  await row.click();
  await expect(price).toHaveValue("1499");
});

test("emptying a quiz price on sale does not say the quizzes are free", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Quiz pass course",
    pricing: "paid",
    price: 4999,
  });
  await academy.signInAsAdmin();
  await page.goto(`/courses/${course.id}/edit/pricing`);
  await page
    .getByRole("button", { name: "Paid, course quiz pass" })
    .or(page.getByRole("radio", { name: "Paid, course quiz pass" }))
    .click({ timeout: 60_000 });
  const staysFree = page.getByText("Until then they stay free.");
  await expect(staysFree).toBeVisible();

  const price = page.getByRole("textbox", { name: "Quiz pass price" });
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes("quiz") &&
      response.request().method() !== "GET" &&
      response.ok(),
  );
  await price.fill("499");
  await saved;
  await price.fill("");
  await expect(
    page.getByText("Price must be a whole number greater than 0."),
  ).toBeVisible();
  await expect(staysFree).toHaveCount(0);
});
