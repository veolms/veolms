import type { APIRequestContext, Page, Route } from "@playwright/test";

import { PORTS } from "./support/ports";
import { expect, test, type TestLearner } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;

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

type Academy = Parameters<Parameters<typeof test>[2]>[0]["academy"];

/** Two classmates and their course group, where Ravi has written. */
async function setUpClassmates(academy: Academy, request: APIRequestContext) {
  const course = await academy.createCourse({
    title: "Message Person Course",
    pricing: "free",
  });
  const [asha, ravi] = await Promise.all([
    academy.createLearner("Asha"),
    academy.createLearner("Ravi"),
  ]);
  await Promise.all([
    academy.giveCourse(asha, course),
    academy.giveCourse(ravi, course),
  ]);

  // The course group, where classmates talk and may write privately.
  const admin = await academy.adminSession();
  const { room: group } = await call<{ room: { id: string } }>(
    request,
    admin,
    "post",
    `/chat/courses/${course.id}/room`,
  );
  await call(request, admin, "patch", `/chat/rooms/${group.id}/settings`, {
    postingPolicy: "everyone",
    directMessagesAllowed: true,
  });
  for (const learner of [asha, ravi]) {
    await call(request, learner, "get", `/chat/rooms/${group.id}`);
  }
  await call(request, ravi, "post", `/chat/rooms/${group.id}/messages`, {
    clientId: crypto.randomUUID(),
    body: "Anyone stuck on lesson 2?",
  });
  return { asha, ravi, group, course };
}

test("a learner messages a classmate from their card: the chat opens at once and the first message arrives", async ({
  page,
  request,
  academy,
}) => {
  const { asha, ravi, group } = await setUpClassmates(academy, request);

  await academy.signInAs(asha);
  await page.goto(`/chat/${group.id}`);
  const groupChat = page.getByRole("region", { name: "Message Person Course" });
  await expect(groupChat.getByText("Anyone stuck on lesson 2?")).toBeVisible();

  const started: string[] = [];
  page.on("request", (sent) => {
    if (sent.method() === "POST" && sent.url().endsWith("/chat/direct")) {
      started.push(sent.url());
    }
  });

  await groupChat
    .getByRole("button", { name: ravi.displayName, exact: true })
    .click();
  await page.getByRole("button", { name: "Message", exact: true }).click();

  // The chat with Ravi is open before anything is asked of the server.
  const chat = page.getByRole("region", {
    name: ravi.displayName,
    exact: true,
  });
  await expect(chat).toBeVisible();
  const box = chat.getByRole("textbox", { name: "Type a message" });
  await expect(box).toBeVisible();
  await expect(chat.getByRole("button", { name: "Attach" })).toHaveCount(0);
  expect(started).toHaveLength(0);

  // As in a real chat, the header says when they were last on (or that
  // there is contact info to see), and opens their contact info beside it.
  const header = chat.getByRole("button", { name: "Contact info" });
  await expect(header).toContainText(ravi.displayName);
  await expect(header).toContainText(/online|last seen|contact info/iu);
  await header.click();
  const info = page.getByRole("complementary", { name: "Contact info" });
  await expect(
    info.getByRole("heading", { name: ravi.displayName }),
  ).toBeVisible();
  await info.getByRole("button", { name: "Close" }).click();
  await expect(info).toBeHidden();
  expect(started).toHaveLength(0);

  await box.fill("Yes! Want to go through it together?");
  await chat.getByRole("button", { name: "Send" }).click();

  // The chat is real now: its own address, the message sent, a request
  // waiting for Ravi, and the chat in the list.
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
  const messages = chat.getByRole("log", { name: "Messages" });
  await expect(
    messages.getByText("Yes! Want to go through it together?"),
  ).toBeVisible();
  await expect(
    messages.getByRole("img", { name: /^(Sent|Delivered|Read)$/u }),
  ).toBeVisible();
  await expect(
    chat.getByText("Waiting for them to accept your message request."),
  ).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "Chats" })
      .getByRole("button", { name: new RegExp(`^${ravi.displayName} `, "u") }),
  ).toBeVisible();
  expect(started).toHaveLength(1);

  // Ravi has it.
  const roomId = new URL(page.url()).pathname.split("/").pop()!;
  const received = await call<{ messages: { body: string }[] }>(
    request,
    ravi,
    "get",
    `/chat/rooms/${roomId}/messages`,
  );
  expect(received.messages.map((message) => message.body)).toContain(
    "Yes! Want to go through it together?",
  );
});

test("a first message that fails keeps its text, and sending again works", async ({
  page,
  request,
  academy,
}) => {
  const { asha, ravi, group } = await setUpClassmates(academy, request);
  await academy.signInAs(asha);
  await page.goto(`/chat/${group.id}`);
  const groupChat = page.getByRole("region", { name: "Message Person Course" });
  await groupChat
    .getByRole("button", { name: ravi.displayName, exact: true })
    .click();
  await page.getByRole("button", { name: "Message", exact: true }).click();
  const chat = page.getByRole("region", {
    name: ravi.displayName,
    exact: true,
  });
  const box = chat.getByRole("textbox", { name: "Type a message" });

  // The server refuses the first try.
  await page.route("**/chat/direct", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Something went wrong" } }),
    }),
  );
  await box.fill("Shall we study together?");
  await chat.getByRole("button", { name: "Send" }).click();

  // Still a draft, and nothing typed is lost.
  await expect(box).toHaveValue("Shall we study together?");
  await expect(page).toHaveURL(/\/chat\?to=/u);

  await page.unroute("**/chat/direct");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
  await expect(
    chat
      .getByRole("log", { name: "Messages" })
      .getByText("Shall we study together?"),
  ).toBeVisible();
});

test("leaving a draft while its first message is sending does not pull the learner back", async ({
  page,
  request,
  academy,
}) => {
  const { asha, ravi, group } = await setUpClassmates(academy, request);
  await academy.signInAs(asha);
  await page.goto(`/chat/${group.id}`);
  const groupChat = page.getByRole("region", { name: "Message Person Course" });
  await groupChat
    .getByRole("button", { name: ravi.displayName, exact: true })
    .click();
  await page.getByRole("button", { name: "Message", exact: true }).click();
  const chat = page.getByRole("region", {
    name: ravi.displayName,
    exact: true,
  });

  // Hold the request, as on a slow connection.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/chat/direct", async (route) => {
    await held;
    await route.continue();
  });
  await chat
    .getByRole("textbox", { name: "Type a message" })
    .fill("Are you there?");
  await chat.getByRole("button", { name: "Send" }).click();

  // The learner goes back to the course group before it finishes.
  await page
    .getByRole("list", { name: "Chats" })
    .getByRole("button", { name: /^Message Person Course/u })
    .click();
  await expect(page).toHaveURL(new RegExp(`/chat/${group.id}$`, "u"));

  const done = page.waitForResponse(
    (response) =>
      response.url().endsWith("/chat/direct") &&
      response.request().method() === "POST",
  );
  release();
  await done;

  // The message went through, and the learner stays where they are.
  await expect(page).toHaveURL(new RegExp(`/chat/${group.id}$`, "u"));
  await expect(
    page
      .getByRole("list", { name: "Chats" })
      .getByRole("button", { name: new RegExp(`^${ravi.displayName} `, "u") }),
  ).toBeVisible();
});

/** Asha's new chat with Ravi, its first message held until the test answers. */
async function sendFirstAndHold(
  page: Page,
  request: APIRequestContext,
  academy: Academy,
) {
  const { asha, ravi, group, course } = await setUpClassmates(academy, request);
  await academy.signInAs(asha);
  await page.goto(`/chat/${group.id}`);
  await page
    .getByRole("region", { name: "Message Person Course" })
    .getByRole("button", { name: ravi.displayName, exact: true })
    .click();
  await page.getByRole("button", { name: "Message", exact: true }).click();
  const chat = page.getByRole("region", {
    name: ravi.displayName,
    exact: true,
  });
  const box = chat.getByRole("textbox", { name: "Type a message" });
  const messages = chat.getByRole("log", { name: "Messages" });

  type Reply = (route: Route) => Promise<void>;
  let answer: (reply: Reply) => void = () => {};
  const reply = new Promise<Reply>((resolve) => (answer = resolve));
  await page.route("**/chat/direct", async (route) => (await reply)(route));

  await box.fill("Are we studying today?");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(messages.getByText("Are we studying today?")).toBeVisible();
  await expect(box).toHaveValue("");
  return { ravi, course, box, messages, answer };
}

test("text typed while a failing first message sends stays in the box", async ({
  page,
  request,
  academy,
}) => {
  const { box, messages, answer } = await sendFirstAndHold(
    page,
    request,
    academy,
  );

  await box.fill("And tomorrow?");
  answer((route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Something went wrong" } }),
    }),
  );

  // The failed message is gone, and the new text is not overwritten by it.
  await expect(messages.getByText("Are we studying today?")).toBeHidden();
  await expect(box).toHaveValue("And tomorrow?");
  await expect(page).toHaveURL(/\/chat\?to=/u);
});

test("on a shared computer, a first message that fails does not come back in the box of who signed in meanwhile", async ({
  page,
  request,
  academy,
}) => {
  const { course, box, messages, answer } = await sendFirstAndHold(
    page,
    request,
    academy,
  );
  const next = await academy.createLearner("nextperson");
  await academy.giveCourse(next, course);
  await academy.signInAs(next);
  const heard = page.waitForResponse(`${API}/auth/me`);
  // As another tab of this browser tells it.
  await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage")));
  expect(await (await heard).text()).toContain(next.userId);
  await expect(messages.getByText("Are we studying today?")).toBeHidden();

  const failed = page.waitForResponse("**/chat/direct");
  answer((route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "Something went wrong" } }),
    }),
  );
  await failed;
  await expect(page.getByText("Something went wrong")).toBeVisible();
  await expect(box).toHaveValue("");
  // Nor from what this device keeps (written a moment after).
  await page.waitForTimeout(1_000);
  await page.reload();
  await expect(box).toBeVisible();
  await expect(box).toHaveValue("");
});

test("text typed while the first message sends goes with it to the real chat", async ({
  page,
  request,
  academy,
}) => {
  const { ravi, box, messages, answer } = await sendFirstAndHold(
    page,
    request,
    academy,
  );

  await box.fill("And tomorrow?");
  answer((route) => route.continue());

  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
  await expect(
    messages.getByRole("img", { name: /^(Sent|Delivered|Read)$/u }),
  ).toBeVisible();

  // Once Ravi accepts, the box is back, with what was typed still in it.
  const roomId = new URL(page.url()).pathname.split("/").pop()!;
  await call(request, ravi, "post", `/chat/direct/${roomId}/accept`);
  await expect(box).toHaveValue("And tomorrow?");
});

test("a first message the server saved but never answered opens that chat, not a second copy", async ({
  page,
  request,
  academy,
}) => {
  const { asha, ravi, group } = await setUpClassmates(academy, request);
  await academy.signInAs(asha);
  await page.goto(`/chat/${group.id}`);
  const groupChat = page.getByRole("region", { name: "Message Person Course" });
  await groupChat
    .getByRole("button", { name: ravi.displayName, exact: true })
    .click();
  await page.getByRole("button", { name: "Message", exact: true }).click();
  const chat = page.getByRole("region", {
    name: ravi.displayName,
    exact: true,
  });

  // The server takes the message, but its answer never arrives.
  let sent = 0;
  await page.route("**/chat/direct", async (route) => {
    sent += 1;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await chat
    .getByRole("textbox", { name: "Type a message" })
    .fill("Did my first message arrive?");
  await chat.getByRole("button", { name: "Send" }).click();

  // The draft finds the chat that now exists and opens it, with the one
  // message already there.
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/u);
  await expect(
    chat
      .getByRole("log", { name: "Messages" })
      .getByText("Did my first message arrive?"),
  ).toHaveCount(1);
  expect(sent).toBe(1);
});
