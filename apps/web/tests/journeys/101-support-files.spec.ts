/**
 * Files on a report to support: ZIP and code files are taken as in chat, and
 * a file that does not upload never keeps the report from being sent; the
 * learner is told which one was left out.
 */
import type { Page } from "@playwright/test";

import { API, keepChatFiles, serverMessages } from "./support/chatFiles";
import { PORTS, WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const UPLOADS = `http://127.0.0.1:${PORTS.api}/v1/support/attachments`;

const file = (name: string, mimeType: string) => ({
  name,
  mimeType,
  buffer: Buffer.from(`the bytes of ${name}`),
});

async function attach(page: Page, ...files: ReturnType<typeof file>[]) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).click();
  await (await chooser).setFiles(files);
}

test("a report goes with its ZIP and code files, and without the one that failed", async ({
  page,
  academy,
}) => {
  await academy.signedInLearner("support_files");
  // The connection drops each time this one file goes up.
  await page.route(UPLOADS, (route) =>
    route.request().postDataBuffer()?.includes("broken.png")
      ? route.abort()
      : route.fallback(),
  );
  await page.goto("/support/new?type=problem");
  await page.getByRole("radio", { name: "Something's broken" }).click();
  await page
    .getByRole("textbox", { name: "Describe the problem" })
    .fill("The lab does not run my program");
  await attach(
    page,
    file("project.zip", "application/x-zip-compressed"),
    file("main.py", "text/x-python"),
    file("broken.png", "image/png"),
    // Refused before it is sent: said by name too, not dropped.
    file("setup.exe", "application/x-msdownload"),
  );
  await expect(
    page.getByText("broken.png, setup.exe didn't upload."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Submit" }).click();
  await expect(
    page.getByRole("heading", { name: "Report sent" }),
  ).toBeVisible();
  await expect(
    page.getByText("Sent without broken.png, setup.exe"),
  ).toBeVisible();

  await page.getByRole("link", { name: "View my report" }).click();
  await expect(page.getByText("project.zip")).toBeVisible();
  await expect(page.getByText("main.py")).toBeVisible();
  await expect(page.getByText("broken.png")).toHaveCount(0);
});

test("a message to Veo goes without a file that is refused, and says so", async ({
  page,
  academy,
}) => {
  await keepChatFiles(page.context());
  const course = await academy.createCourse({
    title: "Files to Veo",
    pricing: "free",
  });
  await academy.signInAsAdmin();
  const created = await page.request.post(
    `${API}/chat/courses/${course.id}/room`,
  );
  const { data } = (await created.json()) as { data: { room: { id: string } } };
  const roomId = data.room.id;
  // The agent is off in these tests: this chat stands in for the one with it.
  await page.route(`${API}/veo-agent`, (route) =>
    route.fulfill({
      headers: {
        "access-control-allow-origin": WEB_URL,
        "access-control-allow-credentials": "true",
      },
      json: {
        success: true,
        statusCode: 200,
        data: {
          available: true,
          agent: null,
          canEditProfile: false,
          roomId,
          canMakeTasks: false,
          ready: true,
          suggestions: [],
        },
      },
    }),
  );
  await page.route(`${API}/chat/rooms/${roomId}/uploads`, (route) =>
    route.request().postDataJSON()?.name === "too-much.txt"
      ? route.fulfill({
          status: 429,
          headers: {
            "access-control-allow-origin": WEB_URL,
            "access-control-allow-credentials": "true",
          },
          json: {
            error: { code: "CHAT_UPLOAD_QUOTA", message: "Try tomorrow." },
          },
        })
      : route.fallback(),
  );
  await page.goto(`/chat/${roomId}`);
  await page
    .getByRole("textbox", { name: "Type a message" })
    .fill("I was charged twice");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach" }).click();
  await page.getByRole("menuitem", { name: "Document" }).click();
  await (
    await chooser
  ).setFiles([
    file("bill.txt", "text/plain"),
    file("too-much.txt", "text/plain"),
  ]);
  await page.getByRole("button", { name: "Send", exact: true }).click();

  await expect
    .poll(async () =>
      (await serverMessages(page, roomId)).map((message) => [
        message.body,
        message.attachments.length,
      ]),
    )
    .toEqual([["I was charged twice\n\n[Not attached: too-much.txt]", 1]]);
  // The chat list shows a chat's last words, and other tests share this
  // admin: "attached" there would be a second thing called "Attach".
  const last = await page.request.post(`${API}/chat/rooms/${roomId}/messages`, {
    data: { clientId: crypto.randomUUID(), body: "Thank you" },
  });
  expect(last.ok(), await last.text()).toBe(true);
});
