/**
 * A comment on a task that is still being sent when the panel moves to the
 * next task: coming back, it does not wait in the box as if it were unsent,
 * which would send it twice. One the server refused does wait there, also when
 * the box was open again by then, and never in place of newer words.
 */
import { API } from "./support/chatFiles";
import { expect, test } from "./support/test";

test("a comment sent just before moving on is sent once, and a refused one is kept", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
  for (const title of ["Check the sound", "Check the slides"]) {
    const made = await page.request.post(`${API}/tasks`, { data: { title } });
    expect(made.ok(), await made.text()).toBe(true);
  }

  let sent = 0;
  let refuse = false;
  await page.route(/\/v1\/tasks\/[^/]+\/comments$/u, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent += 1;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    return refuse ? route.abort() : route.continue();
  });

  await page.goto("/tasks");
  await page
    .getByRole("button", { name: "Check the slides" })
    .first()
    .click({ timeout: 60_000 });
  const panel = page.getByRole("complementary", { name: "Task details" });
  const box = panel.getByRole("textbox", { name: "Comment" });
  const send = panel.getByRole("button", { name: "Comment", exact: true });
  const moveOnAndBack = async () => {
    await panel.getByRole("button", { name: "Next task" }).click();
    await expect(
      panel.getByRole("heading", { name: "Check the sound" }),
    ).toBeVisible();
    await panel.getByRole("button", { name: "Previous task" }).click();
    await expect(
      panel.getByRole("heading", { name: "Check the slides" }),
    ).toBeVisible();
  };

  await box.click();
  await page.keyboard.type("The third one is blurred");
  await send.click();
  await moveOnAndBack();
  await expect(box).not.toContainText("The third one");
  await expect(send).toBeDisabled();
  await expect(panel.getByText("The third one is blurred")).toBeVisible({
    timeout: 15_000,
  });
  expect(sent).toBe(1);

  // Refused after moving on: what was written is there again.
  refuse = true;
  await box.click();
  await page.keyboard.type("Not received");
  await send.click();
  await panel.getByRole("button", { name: "Next task" }).click();
  await expect.poll(() => sent).toBe(2);
  await page.waitForTimeout(4_000);
  await panel.getByRole("button", { name: "Previous task" }).click();
  await expect(box).toContainText("Not received");
});

test("a comment refused after its box was opened again comes back with its file", async ({
  page,
  academy,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await academy.signInAsAdmin();
  for (const title of ["Trim the intro", "Trim the outro"]) {
    const made = await page.request.post(`${API}/tasks`, { data: { title } });
    expect(made.ok(), await made.text()).toBe(true);
  }
  const waiting: (() => void)[] = [];
  let refuse = true;
  await page.route(/\/v1\/tasks\/[^/]+\/comments$/u, async (route) => {
    if (route.request().method() !== "POST" || !refuse) return route.fallback();
    await new Promise<void>((answer) => waiting.push(answer));
    return route.abort();
  });

  await page.goto("/tasks");
  await page
    .getByRole("button", { name: "Trim the outro" })
    .first()
    .click({ timeout: 60_000 });
  const panel = page.getByRole("complementary", { name: "Task details" });
  const box = panel.getByRole("textbox", { name: "Comment" });
  const send = panel.getByRole("button", { name: "Comment", exact: true });
  const file = panel.getByRole("button", { name: "Remove cut.txt" });
  const go = async (button: string, title: string) => {
    await panel.getByRole("button", { name: button }).click();
    await expect(panel.getByRole("heading", { name: title })).toBeVisible();
  };
  const moveOnAndBack = async () => {
    await go("Next task", "Trim the intro");
    await go("Previous task", "Trim the outro");
  };
  const refuseNow = async () => {
    await expect.poll(() => waiting.length).toBe(1);
    const failed = page.waitForEvent("requestfailed", (request) =>
      request.url().endsWith("/comments"),
    );
    waiting.pop()!();
    await failed;
  };

  await box.click();
  await page.keyboard.type("Cut it at ten seconds");
  await panel
    .locator('input[type="file"]')
    .last()
    .setInputFiles({
      name: "cut.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("00:10"),
    });
  await expect(file).toBeVisible();
  await expect(send).toBeEnabled({ timeout: 30_000 });
  await send.click();
  await moveOnAndBack();
  await expect(box).not.toContainText("Cut it");
  await refuseNow();
  await expect(box).toContainText("Cut it at ten seconds");
  await expect(file).toBeVisible();

  // Refused while something newer is being written: both are kept.
  await send.click();
  await moveOnAndBack();
  await box.click();
  await page.keyboard.type("Newer words");
  await refuseNow();
  await moveOnAndBack();
  await expect(box).toContainText("Newer words");
  await expect(box).not.toContainText("Cut it");

  // Once the newer one is sent, the refused one is there to send again.
  refuse = false;
  await send.click();
  await expect(box).toContainText("Cut it at ten seconds");
  await expect(file).toBeVisible();
  await expect(send).toBeEnabled();
  await send.click();
  await expect(box).not.toContainText("Cut it");
  await expect(panel.getByText("Newer words")).toHaveCount(1);
  await expect(panel.getByText("Cut it at ten seconds")).toHaveCount(1);
});
