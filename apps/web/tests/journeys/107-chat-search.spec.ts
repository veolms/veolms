import type { APIRequestContext, Page } from "@playwright/test";

import { PORTS } from "./support/ports";
import { expect, test, type Academy, type TestLearner } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;
const WANTED = "The homework is due on Friday";
/** Few and tall: the server allows only so many messages in a short time. */
const OTHERS = 3;

async function call<T>(
  request: APIRequestContext,
  who: { session: TestLearner["session"] },
  method: "get" | "post" | "patch",
  path: string,
  data?: unknown,
): Promise<T> {
  const response = await request[method](`${API}${path}`, {
    headers: { cookie: `${who.session.name}=${who.session.value}` },
    ...(data === undefined ? {} : { data }),
  });
  const body = await response.text();
  expect(response.ok(), body).toBe(true);
  return (JSON.parse(body) as { data: T }).data;
}

/** Asha has a group open whose wanted message is far above the newest one. */
async function openGroup(
  page: Page,
  academy: Academy,
  request: APIRequestContext,
) {
  const course = await academy.createCourse({
    title: "Search Course",
    pricing: "free",
  });
  const asha = await academy.createLearner("Asha");
  await academy.giveCourse(asha, course);
  const admin = await academy.adminSession();
  const { room } = await call<{ room: { id: string } }>(
    request,
    admin,
    "post",
    `/chat/courses/${course.id}/room`,
  );
  const path = `/chat/rooms/${room.id}`;
  await call(request, asha, "get", path);
  let seq = 0;
  for (const body of [
    WANTED,
    ...Array.from(
      { length: OTHERS },
      (_, i) => `${"A line of the note\n".repeat(20)}Note number ${i + 1}`,
    ),
  ]) {
    const { message } = await call<{ message: { seq: number } }>(
      request,
      admin,
      "post",
      `${path}/messages`,
      { clientId: crypto.randomUUID(), body },
    );
    seq = message.seq;
  }
  // Read already, so the chat opens at the newest one.
  await call(request, asha, "post", "/chat/receipts", {
    receipts: [{ roomId: room.id, readSeq: seq }],
  });

  await academy.signInAs(asha);
  await page.goto(`/chat/${room.id}`);
  const chat = page.getByRole("region", { name: "Search Course" });
  await expect(chat.getByText(`Note number ${OTHERS}`)).toBeInViewport();
  return {
    wanted: chat.getByText(WANTED),
    open: page.getByRole("button", { name: "Search messages" }),
    field: page.getByRole("searchbox", { name: "Search in this chat" }),
    result: page
      .getByRole("complementary", { name: "Search messages" })
      .getByRole("button", { name: /due on Friday/u }),
  };
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("search opens from the chat's top bar, and a result closes it and shows the message", async ({
    page,
    request,
    academy,
  }) => {
    const { wanted, open, field, result } = await openGroup(
      page,
      academy,
      request,
    );

    await open.click();
    await expect(field).toBeFocused();
    await field.fill("homework");
    await result.click();
    await expect(field).toBeHidden();
    await expect(wanted).toBeInViewport();

    // Back from search leads to the chat, not to the list of chats.
    await open.click();
    await page.getByRole("button", { name: "Back from search" }).click();
    await expect(field).toBeHidden();
    await expect(open).toBeVisible();
  });
});

test("on a computer the search stays open beside the message it found", async ({
  page,
  request,
  academy,
}) => {
  const { wanted, open, field, result } = await openGroup(
    page,
    academy,
    request,
  );

  await open.click();
  await field.fill("homework");
  await expect(result).toBeVisible();
  await field.press("Enter");
  await expect(wanted).toBeInViewport();
  await expect(field).toHaveValue("homework");

  // Enter on the button that clears the words only clears them.
  await page.getByRole("button", { name: "Clear search" }).press("Enter");
  await expect(field).toHaveValue("");
  await page.getByRole("button", { name: "Close search" }).click();
  await expect(field).toBeHidden();
});
