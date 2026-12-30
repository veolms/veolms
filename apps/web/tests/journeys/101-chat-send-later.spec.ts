import type { Page } from "@playwright/test";

import { API, serverMessages } from "./support/chatFiles";
import { Academy, expect, test } from "./support/test";

async function openCourseChat(page: Page, academy: Academy) {
  const title = "Send Later Course";
  const course = await academy.createCourse({ title, pricing: "free" });
  await academy.signInAsAdmin();
  const created = await page.request.post(
    `${API}/chat/courses/${course.id}/room`,
  );
  const body = await created.text();
  expect(created.ok(), body).toBe(true);
  const roomId = (JSON.parse(body) as { data: { room: { id: string } } }).data
    .room.id;
  await page.goto(`/chat/${roomId}`);
  return { roomId, title };
}

const messageBox = (page: Page) =>
  page.getByRole("textbox", { name: "Type a message" });

test("a team member schedules a message, finds it in the list, changes it, and it arrives once at its time", async ({
  page,
  academy,
}) => {
  // It waits for a real minute to come.
  test.setTimeout(240_000);
  const { roomId, title } = await openCourseChat(page, academy);
  const chat = page.getByRole("region", { name: title, exact: true });

  // "/schedule" with the arrow keys and Enter, the text, the first time.
  await messageBox(page).pressSequentially("/");
  await expect(
    page.getByRole("option", { name: /See everything/ }),
  ).toBeVisible();
  await messageBox(page).press("Enter");
  const time = page.getByRole("dialog", { name: "When should it go out?" });
  await expect(time).toBeVisible();
  await messageBox(page).fill("The class starts at nine");
  await messageBox(page).press("Enter");
  await expect(page.getByText(/^Sends /)).toBeVisible();
  await expect(messageBox(page)).toHaveValue("");
  await expect(chat.getByText("The class starts at nine")).toHaveCount(0);
  expect(await serverMessages(page, roomId)).toEqual([]);

  // The list has it, also after the page was closed and opened again.
  await page.reload();
  await messageBox(page).fill("/scheduled");
  await messageBox(page).press("Enter");
  const list = page.getByRole("complementary", { name: "Scheduled messages" });
  await expect(list.getByText("The class starts at nine")).toBeVisible();
  await expect(list.getByText("1 of 10")).toBeVisible();

  // Its text is changed, then its time: to the minute that begins next.
  await list
    .getByRole("button", { name: `Change the message to ${title}` })
    .click();
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("The class starts at ten");
  // Going back before Save asks first, and Stay keeps the new words.
  await page
    .getByRole("button", { name: "Back to all scheduled messages" })
    .click();
  const question = page.getByRole("dialog", { name: "Leave without saving?" });
  await question.getByRole("button", { name: "Stay" }).click();
  await expect(question).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Message", exact: true }),
  ).toHaveValue("The class starts at ten");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(list.getByText("The class starts at ten")).toBeVisible();

  await list.getByRole("button", { name: `More for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Change time" }).click();
  await expect(time).toBeVisible();
  const { day, clock } = await page.evaluate(() => {
    // Two minutes when this one is nearly over: the time must be ahead.
    const at = new Date(
      Date.now() + (new Date().getSeconds() > 45 ? 120_000 : 60_000),
    );
    return {
      day: at.toLocaleDateString("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
      }),
      clock: at.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
      }),
    };
  });
  await time.getByRole("button", { name: /^Day/ }).click();
  await time.getByRole("button", { name: day, exact: true }).click();
  await time.getByRole("textbox", { name: /^Time/ }).fill(clock);
  await time.getByRole("button", { name: "Save", exact: true }).click();
  await expect(time).toHaveCount(0);

  // It arrives by itself, once, and nothing waits any more.
  await expect(chat.getByText("The class starts at ten")).toBeVisible({
    timeout: 150_000,
  });
  await expect(list.getByText("Nothing is waiting")).toBeVisible();
  expect((await serverMessages(page, roomId)).map(({ body }) => body)).toEqual([
    "The class starts at ten",
  ]);
});
