/**
 * Money on the Edit Course page. On a published course a new price waits
 * for "Save price": leaving the part, Preview and Unpublish never send it.
 */
import type { Page } from "@playwright/test";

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
