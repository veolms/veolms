import type { Page } from "@playwright/test";

import { API, keepChatFiles, serverMessages } from "./support/chatFiles";
import { Academy, expect, test } from "./support/test";

async function openCourseChat(page: Page, academy: Academy, person?: string) {
  const title = "Send Later Course";
  const course = await academy.createCourse({ title, pricing: "free" });
  const member = person ? await academy.createLearner(person) : null;
  if (member) await academy.giveCourse(member, course);
  await academy.signInAsAdmin();
  const created = await page.request.post(
    `${API}/chat/courses/${course.id}/room`,
  );
  const body = await created.text();
  expect(created.ok(), body).toBe(true);
  const roomId = (JSON.parse(body) as { data: { room: { id: string } } }).data
    .room.id;
  await page.goto(`/chat/${roomId}`);
  return { roomId, title, member };
}

const inList = (page: Page) =>
  page.getByRole("complementary", { name: "Scheduled messages" });

/** What waits, as the server has it. */
async function waiting(page: Page) {
  const answer = await page.request.get(`${API}/chat/scheduled`);
  const { data } = (await answer.json()) as {
    data: { messages: { body: string; attachments: { name: string }[] }[] };
  };
  return data.messages.map(({ body, attachments }) =>
    [body, ...attachments.map((file) => file.name)].join("|"),
  );
}

/** Whether everyone in the chat hears of the message that waits. */
async function tellsEveryone(page: Page) {
  const answer = await page.request.get(`${API}/chat/scheduled`);
  const { data } = (await answer.json()) as {
    data: { messages: { mentionAll: boolean }[] };
  };
  return data.messages.map((message) => message.mentionAll);
}

/** New words for the message that waits, as another device sends them. */
const changeElsewhere = (page: Page, words: string) =>
  page.evaluate(
    async ([api, body]) => {
      const ask = async (path: string, init: RequestInit = {}) =>
        (await (
          await fetch(`${api}${path}`, { credentials: "include", ...init })
        ).json()) as { data: { messages: { id: string }[] } };
      const { data } = await ask("/chat/scheduled");
      await ask(`/chat/scheduled/${data.messages[0]!.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body }),
      });
    },
    [API, words] as const,
  );

/** What was sent: the words and the files of each message. */
const sent = async (page: Page, roomId: string) =>
  (await serverMessages(page, roomId)).map(({ body, attachments }) =>
    [body, ...attachments.map((file) => file.name)].join("|"),
  );

const textFile = (name: string) => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(name),
});

/** Every upload stops half way until it is let through. */
async function slowUploads(page: Page) {
  let letGo = () => {};
  let gate = Promise.resolve();
  await page.route("http://127.0.0.1:9/**", async (route) => {
    if (route.request().method() === "PUT") await gate;
    await route.fallback();
  });
  return {
    stop: () => (gate = new Promise((resolve) => (letGo = resolve))),
    go: () => letGo(),
  };
}

/** A file with a caption, for the first time the window offers. */
async function scheduleFile(page: Page, name: string, caption: string) {
  await page.getByRole("button", { name: "Attach" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Document" }).click();
  await (await chooser).setFiles(textFile(name));
  await messageBox(page).fill(`${caption} /schedule`);
  await messageBox(page).press("Enter");
  await expect(
    page.getByRole("dialog", { name: "When should it go out?" }),
  ).toBeVisible();
  await messageBox(page).press("Enter");
}

async function openInList(page: Page, title: string) {
  await messageBox(page).fill("/scheduled");
  await messageBox(page).press("Enter");
  await inList(page)
    .getByRole("button", { name: `Change the message to ${title}` })
    .click();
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

async function deleteInList(page: Page, title: string) {
  await inList(page)
    .getByRole("button", { name: `More for ${title}` })
    .click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect.poll(() => waiting(page)).toEqual([]);
}

test("words with /schedule after them never go out at once", async ({
  page,
  academy,
}) => {
  const { roomId, title } = await openCourseChat(page, academy);
  const time = page.getByRole("dialog", { name: "When should it go out?" });
  await messageBox(page).fill("The exam is cancelled /schedule");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(time).toBeVisible();
  await expect(messageBox(page)).toHaveValue("The exam is cancelled");
  expect(await serverMessages(page, roomId)).toEqual([]);

  // Undo while the server is still answering: the words come back when it is
  // sure that nothing waits there after all.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(`${API}/chat/scheduled`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await messageBox(page).press("Enter");
  await expect.poll(() => waiting(page)).toEqual(["The exam is cancelled"]);
  await page.getByRole("button", { name: "Undo" }).click();
  answer();
  await expect(time).toBeVisible();
  await expect(messageBox(page)).toHaveValue("The exam is cancelled");
  expect(await waiting(page)).toEqual([]);
  expect(await serverMessages(page, roomId)).toEqual([]);

  // The answer is lost, and the words are changed on another device: this
  // one asks again later and leaves them as they are now.
  await page.unrouteAll();
  await page.route(`${API}/chat/scheduled`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await messageBox(page).press("Enter");
  await expect.poll(() => waiting(page)).toEqual(["The exam is cancelled"]);
  await changeElsewhere(page, "The exam is on Friday");
  await expect.poll(() => waiting(page)).toEqual(["The exam is on Friday"]);
  await page.unrouteAll();
  const again = page.waitForResponse(
    (response) =>
      response.url() === `${API}/chat/scheduled` &&
      response.request().method() === "POST",
  );
  await page.reload();
  expect((await again).status()).toBe(201);
  await messageBox(page).fill("/scheduled");
  await messageBox(page).press("Enter");
  await expect(inList(page).getByText("The exam is on Friday")).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(await waiting(page)).toEqual(["The exam is on Friday"]);
  expect(await serverMessages(page, roomId)).toEqual([]);

  // Only the time is changed here, and the words on another device while the
  // message is open: both changes stay.
  await inList(page)
    .getByRole("button", { name: `Change the message to ${title}` })
    .click();
  await page.getByRole("button", { name: /^Change the time/ }).click();
  await time.getByRole("textbox", { name: /^Time/ }).fill("11:47 PM");
  await time.getByRole("button", { name: "Save", exact: true }).click();
  await changeElsewhere(page, "The exam is on Monday");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(inList(page).getByText(/11:47/)).toBeVisible();
  expect(await waiting(page)).toEqual(["The exam is on Monday"]);
  await deleteInList(page, title);

  // The answer is lost again, and now the words are changed on this device:
  // they are the ones that wait.
  await inList(page).getByRole("button", { name: "Close" }).click();
  await page.route(`${API}/chat/scheduled`, async (route) => {
    // Nor does the list hear that the server has it.
    if (route.request().method() === "POST") await route.fetch();
    await route.abort();
  });
  await messageBox(page).fill("Bring a pen /schedule");
  await messageBox(page).press("Enter");
  await expect(time).toBeVisible();
  await messageBox(page).press("Enter");
  await expect.poll(() => waiting(page)).toEqual(["Bring a pen"]);
  await messageBox(page).fill("/scheduled");
  await messageBox(page).press("Enter");
  await expect(inList(page).getByText("Bring a pen")).toBeVisible();
  const steps = () => page.evaluate(() => history.state.idx as number);
  const inTheList = await steps();
  await inList(page)
    .getByRole("button", { name: `Change the message to ${title}` })
    .click();
  await page
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("Bring two pens");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // It closes with a step back once the words are kept on this device, and a
  // step back that comes later than the reload would cancel it.
  await expect.poll(steps).toBe(inTheList);
  await page.unrouteAll();
  await page.reload();
  await expect.poll(() => waiting(page)).toEqual(["Bring two pens"]);
  await messageBox(page).fill("/scheduled");
  await messageBox(page).press("Enter");
  await deleteInList(page, title);

  // The answer is lost once more. Undo before this device knows that the
  // server has it: it is taken back there too, or Undo says it can't be.
  await inList(page).getByRole("button", { name: "Close" }).click();
  let offline = true;
  await page.route(`${API}/chat/scheduled`, async (route) => {
    if (route.request().method() === "POST") await route.fetch();
    if (offline || route.request().method() === "POST") await route.abort();
    else await route.fallback();
  });
  await messageBox(page).fill("Never mind /schedule");
  await messageBox(page).press("Enter");
  await expect(time).toBeVisible();
  await messageBox(page).press("Enter");
  await expect.poll(() => waiting(page)).toEqual(["Never mind"]);
  offline = false;
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(messageBox(page)).toHaveValue("Never mind");
  expect(await waiting(page)).toEqual([]);
  expect(await serverMessages(page, roomId)).toEqual([]);
  await page.unrouteAll();

  // Undo while the server is still answering, and meanwhile it goes out: the
  // words do not come back as if they had not been sent.
  await expect(time).toBeVisible();
  await messageBox(page).fill("Too late");
  let heard = () => {};
  const late = new Promise<void>((resolve) => (heard = resolve));
  await page.route(`${API}/chat/scheduled`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const answer = await route.fetch();
    await late;
    await route.fulfill({ response: answer });
  });
  await messageBox(page).press("Enter");
  await expect.poll(() => waiting(page)).toEqual(["Too late"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.evaluate(async (api) => {
    const list = (await (
      await fetch(`${api}/chat/scheduled`, { credentials: "include" })
    ).json()) as { data: { messages: { id: string }[] } };
    await fetch(`${api}/chat/scheduled/${list.data.messages[0]!.id}/send`, {
      method: "POST",
      credentials: "include",
    });
  }, API);
  heard();
  await expect(page.getByText(/already sent/)).toBeVisible();
  await expect(messageBox(page)).toHaveValue("");
  expect(await sent(page, roomId)).toEqual(["Too late"]);
});

test("a message whose file still goes up can be changed, undone and sent now, and stays one message", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const uploads = await slowUploads(page);
  const { roomId, title } = await openCourseChat(page, academy);
  const caption = page.getByRole("textbox", { name: "Caption" });
  const save = page.getByRole("button", { name: "Save", exact: true });

  // The file arrives while its caption is written: nothing typed is lost.
  uploads.stop();
  await scheduleFile(page, "plan.txt", "The plan");
  await openInList(page, title);
  await caption.fill("The new plan");
  uploads.go();
  await expect.poll(() => waiting(page)).toEqual(["The plan|plan.txt"]);
  await expect(caption).toHaveValue("The new plan");
  await save.click();
  await expect.poll(() => waiting(page)).toEqual(["The new plan|plan.txt"]);

  // Another file in its place while it goes up, and nobody told by name any
  // more, then Undo once it is there: the first one again, and not both.
  await deleteInList(page, title);
  await inList(page).getByRole("button", { name: "Close" }).click();
  uploads.stop();
  await scheduleFile(page, "first.txt", "@everyone swap");
  await openInList(page, title);
  await page.getByRole("button", { name: /^Remove/ }).click();
  await page
    .locator('input[type="file"]')
    .last()
    .setInputFiles(textFile("second.txt"));
  await caption.fill("Swap");
  await save.click();
  uploads.go();
  await expect.poll(() => waiting(page)).toEqual(["Swap|second.txt"]);
  expect(await tellsEveryone(page)).toEqual([false]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => waiting(page)).toEqual(["@everyone swap|first.txt"]);
  expect(await tellsEveryone(page)).toEqual([true]);

  // Undo in the moment the new file is being put in: it stays out, however
  // late that answer comes. Only putting it in is slow, not taking it out.
  let changes = 0;
  let answered = 0;
  page.on("requestfinished", (request) => {
    if (request.method() !== "PATCH") return;
    if (request.postData()?.includes("attachmentIds")) answered += 1;
  });
  let letIn = () => {};
  const slow = new Promise<void>((resolve) => (letIn = resolve));
  let putIn = () => {};
  const puttingIn = new Promise<void>((resolve) => (putIn = resolve));
  await page.route(`${API}/chat/scheduled/*`, async (route) => {
    const change = route.request().postDataJSON() as {
      attachmentIds?: string[];
    } | null;
    if (!change?.attachmentIds || (changes += 1) > 1) return route.fallback();
    putIn();
    await slow;
    await route.fallback();
  });
  await inList(page)
    .getByRole("button", { name: `Change the message to ${title}` })
    .click();
  await page
    .locator('input[type="file"]')
    .last()
    .setInputFiles(textFile("extra.txt"));
  await save.click();
  await puttingIn;
  await page.getByRole("button", { name: "Undo" }).click();
  await page.waitForTimeout(500);
  letIn();
  await expect.poll(() => answered).toBe(2);
  expect(await waiting(page)).toEqual(["@everyone swap|first.txt"]);
  await page.unroute(`${API}/chat/scheduled/*`);

  // Send now with a new file and no words.
  await inList(page)
    .getByRole("button", { name: `Change the message to ${title}` })
    .click();
  await caption.fill("");
  await page.getByRole("button", { name: /^Remove/ }).click();
  await page
    .locator('input[type="file"]')
    .last()
    .setInputFiles(textFile("third.txt"));
  await page.getByRole("button", { name: "Send now" }).click();
  await expect.poll(() => sent(page, roomId)).toEqual(["|third.txt"]);

  // Send now while its file goes up: it goes as soon as that is there.
  await inList(page).getByRole("button", { name: "Close" }).click();
  uploads.stop();
  await scheduleFile(page, "now.txt", "Right now");
  await openInList(page, title);
  await page.getByRole("button", { name: "Send now" }).click();
  uploads.go();
  await expect
    .poll(() => sent(page, roomId))
    .toEqual(["|third.txt", "Right now|now.txt"]);
  expect(await waiting(page)).toEqual([]);
});

test("a person whose @ is taken away while the file goes up is not told", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const uploads = await slowUploads(page);
  const { title, member } = await openCourseChat(page, academy, "Reader");
  const name = member!.displayName;
  const mentions = async () => {
    const answer = await page.request.get(`${API}/chat/scheduled`);
    const { data } = (await answer.json()) as {
      data: { messages: { mentions: string[] }[] };
    };
    return data.messages.map((message) => message.mentions.length);
  };

  uploads.stop();
  await page.getByRole("button", { name: "Attach" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Document" }).click();
  await (await chooser).setFiles(textFile("first.txt"));
  await expect(page.getByText("No preview available")).toBeVisible();
  await messageBox(page).pressSequentially("@Reader", { delay: 10 });
  await page.getByRole("button", { name: `@${name}`, exact: true }).click();
  await expect(messageBox(page)).toHaveValue(`@${name} `);
  await messageBox(page).pressSequentially("please read /schedule");
  await messageBox(page).press("Enter");
  await expect(
    page.getByRole("dialog", { name: "When should it go out?" }),
  ).toBeVisible();
  await messageBox(page).press("Enter");

  await openInList(page, title);
  await page.getByRole("button", { name: /^Remove/ }).click();
  await page
    .locator('input[type="file"]')
    .last()
    .setInputFiles(textFile("second.txt"));
  await page
    .getByRole("textbox", { name: "Caption" })
    .fill(`${name} has read it`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  uploads.go();
  await expect
    .poll(() => waiting(page))
    .toEqual([`${name} has read it|second.txt`]);
  expect(await mentions()).toEqual([0]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(() => waiting(page))
    .toEqual([`@${name} please read|first.txt`]);
  expect(await mentions()).toEqual([1]);
  await deleteInList(page, title);
});

test("a message whose file goes up in one tab is not changed or deleted from another", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const uploads = await slowUploads(page);
  const { roomId, title } = await openCourseChat(page, academy);
  uploads.stop();
  await scheduleFile(page, "plan.txt", "Two tabs");
  await messageBox(page).fill("/scheduled");
  await messageBox(page).press("Enter");

  const other = await context.newPage();
  await other.goto(`/chat/${roomId}`);
  await openInList(other, title);
  await other.getByRole("textbox", { name: "Caption" }).fill("Other words");
  await other.getByRole("button", { name: "Save", exact: true }).click();
  const refused = other.getByText("Its files go up in another tab");
  await expect(refused).toBeVisible();
  await other.reload();
  await messageBox(other).fill("/scheduled");
  await messageBox(other).press("Enter");
  await inList(other)
    .getByRole("button", { name: `More for ${title}` })
    .click();
  await other.getByRole("menuitem", { name: "Delete" }).click();
  await expect(refused).toBeVisible();

  // It is still there, as the other tab was told, and goes up as it was.
  uploads.go();
  await expect.poll(() => waiting(page)).toEqual(["Two tabs|plan.txt"]);
  await other.close();
  await deleteInList(page, title);
  await inList(page).getByRole("button", { name: "Close" }).click();

  // The tab that puts it up is closed: the other one takes over.
  uploads.stop();
  await scheduleFile(page, "second.txt", "Left alone");
  const next = await context.newPage();
  await next.goto(`/chat/${roomId}`);
  await page.close();
  await expect
    .poll(() => waiting(next), { timeout: 90_000 })
    .toEqual(["Left alone|second.txt"]);
  await messageBox(next).fill("/scheduled");
  await messageBox(next).press("Enter");
  await deleteInList(next, title);
});

test("a change saved just as the sending starts is the one that waits", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  // This device takes its time to read what it keeps of a message.
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (this.name === "messages" && this.transaction.mode === "readonly")
        Object.defineProperty(request, "onsuccess", {
          set: (done: () => void) =>
            request.addEventListener("success", () => setTimeout(done, 6_000)),
        });
      return request;
    };
  });
  const uploads = await slowUploads(page);
  const { title } = await openCourseChat(page, academy);
  uploads.stop();
  await scheduleFile(page, "plan.txt", "First words");
  await openInList(page, title);
  await page.getByRole("textbox", { name: "Caption" }).fill("Better words");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Caption" })).toHaveCount(0, {
    timeout: 15_000,
  });
  await page.waitForTimeout(6_000);
  uploads.go();
  await expect.poll(() => waiting(page)).toEqual(["Better words|plan.txt"]);
  await deleteInList(page, title);
});

test("a message is not called deleted in a tab that does not know yet who sends it", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const uploads = await slowUploads(page);
  const { roomId, title } = await openCourseChat(page, academy);
  uploads.stop();
  await scheduleFile(page, "plan.txt", "Still going up");
  await messageBox(page).fill("/scheduled");
  await messageBox(page).press("Enter");

  const other = await context.newPage();
  await other.addInitScript(() => {
    const request = navigator.locks.request.bind(navigator.locks) as (
      ...asked: unknown[]
    ) => Promise<unknown>;
    navigator.locks.request = (async (...asked: unknown[]) => {
      if (String(asked[0]).startsWith("veolms-chat-send:"))
        await new Promise((resolve) => setTimeout(resolve, 8_000));
      return request(...asked);
    }) as typeof navigator.locks.request;
  });
  await other.goto(`/chat/${roomId}`);
  await messageBox(other).fill("/scheduled");
  await messageBox(other).press("Enter");
  await inList(other)
    .getByRole("button", { name: `More for ${title}` })
    .click();
  await other.getByRole("menuitem", { name: "Delete" }).click();
  await expect(other.getByText("Its files go up in another tab")).toBeVisible({
    timeout: 25_000,
  });

  uploads.go();
  await expect.poll(() => waiting(page)).toEqual(["Still going up|plan.txt"]);
  await other.close();
  await deleteInList(page, title);
});

test("a change that was still on its way when its sender signed out leaves nothing on the device", async ({
  page,
  context,
  academy,
}) => {
  await keepChatFiles(context);
  const { title } = await openCourseChat(page, academy);
  await messageBox(page).fill("Shared computer /schedule");
  await messageBox(page).press("Enter");
  await expect(
    page.getByRole("dialog", { name: "When should it go out?" }),
  ).toBeVisible();
  await messageBox(page).press("Enter");
  await expect.poll(() => waiting(page)).toEqual(["Shared computer"]);

  // The server has the change, but its answer comes after the sign-out.
  let answer = () => {};
  const slow = new Promise<void>((resolve) => (answer = resolve));
  let answered = false;
  let saved = (_ok: boolean) => {};
  const changed = new Promise<boolean>((resolve) => (saved = resolve));
  await page.route(`${API}/chat/scheduled/*`, async (route) => {
    const response = await route.fetch();
    if (route.request().method() === "PATCH") saved(response.ok());
    await slow;
    await route.fulfill({ response });
    answered = true;
  });
  await openInList(page, title);
  await page
    .locator('input[type="file"]')
    .last()
    .setInputFiles(textFile("private.txt"));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect(await changed).toBe(true);

  const other = await context.newPage();
  await other.goto("/logout");
  await expect(messageBox(page)).toHaveCount(0);
  answer();
  await expect.poll(() => answered).toBe(true);
  await page.waitForTimeout(1_500);
  const left = await other.evaluate(async () => {
    const name = "veolms-chat-outbox";
    if (!(await indexedDB.databases()).some((one) => one.name === name))
      return 0;
    return new Promise<number>((resolve, reject) => {
      const open = indexedDB.open(name);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const kept = open.result.transaction("messages");
        const count = kept.objectStore("messages").count();
        count.onsuccess = () => resolve(count.result);
        count.onerror = () => reject(count.error);
      };
    });
  });
  expect(left).toBe(0);

  // The team member is shared with other tests: nothing is left waiting.
  await academy.signInAsAdmin();
  const list = await other.request.get(`${API}/chat/scheduled`);
  const { data } = (await list.json()) as {
    data: { messages: { id: string; body: string }[] };
  };
  expect(data.messages.map((one) => one.body)).toEqual(["Shared computer"]);
  await other.request.delete(`${API}/chat/scheduled/${data.messages[0]!.id}`);
});

for (const moment of ["asks again", "hears of the change"] as const) {
  test(`on a shared computer, a message changed before the server ${moment} keeps its change for the person who wrote it`, async ({
    page,
    context,
    academy,
  }) => {
    const { roomId, title } = await openCourseChat(page, academy);
    const next = await academy.createLearner("nextperson");
    const scheduled = `${API}/chat/scheduled`;

    // The server has it, but its answer is lost; then its words are changed.
    await page.route(scheduled, async (route) => {
      if (route.request().method() === "POST") await route.fetch();
      await route.abort();
    });
    await messageBox(page).fill("Bring a pen /schedule");
    await messageBox(page).press("Enter");
    await expect(
      page.getByRole("dialog", { name: "When should it go out?" }),
    ).toBeVisible();
    await messageBox(page).press("Enter");
    await expect.poll(() => waiting(page)).toEqual(["Bring a pen"]);
    await openInList(page, title);
    await page
      .getByRole("textbox", { name: "Message", exact: true })
      .fill("Bring two pens");
    // The page asks again at once, and that answer is lost too.
    const lost = page.waitForEvent("requestfailed", (request) =>
      Boolean(request.postData()?.includes("Bring two pens")),
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await lost;

    // Someone else signs in; this page has not heard of it yet.
    if (moment === "asks again") {
      await academy.signInAs(next);
      await page.unrouteAll();
    } else {
      await page.unrouteAll();
      await page.route(scheduled, async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        const answer = await route.fetch();
        await academy.signInAs(next);
        await route.fulfill({ response: answer });
      });
    }
    const refused = page.waitForResponse(
      (response) =>
        response.url().startsWith(scheduled) && response.status() === 409,
    );
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await refused;
    // The page is now the next person's, without the other one's message.
    await expect(page.getByText("Bring two pens")).toHaveCount(0);
    await page.close();

    // Its writer is back: the change is still there and reaches the server.
    await academy.signInAsAdmin();
    const again = await context.newPage();
    await again.goto(`/chat/${roomId}`);
    await expect.poll(() => waiting(again)).toEqual(["Bring two pens"]);
    expect(await serverMessages(again, roomId)).toEqual([]);
    await messageBox(again).fill("/scheduled");
    await messageBox(again).press("Enter");
    await deleteInList(again, title);
    await expect.poll(() => waiting(again)).toEqual([]);
  });
}
