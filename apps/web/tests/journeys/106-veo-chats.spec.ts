/**
 * The team reads a learner's chat with Veo, takes it over, answers and hands
 * it back; the learner's own chat says that the team can read it.
 */
import { API } from "./support/chatFiles";
import { WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const ROOM = "00000000-0000-4000-8000-000000000106";
const PERSON = {
  id: "00000000-0000-4000-8000-000000000206",
  name: "Kavya Menon",
  avatarUrl: null,
};
const cors = {
  "access-control-allow-origin": WEB_URL,
  "access-control-allow-credentials": "true",
  "access-control-allow-methods": "GET,POST",
  "access-control-allow-headers": "content-type,x-csrf-token",
};
const answer = (value: unknown) => ({
  headers: cors,
  json: { success: true, statusCode: 200, data: value },
});
const refuse = (message: string) => ({
  status: 409,
  headers: cors,
  json: {
    success: false,
    statusCode: 409,
    error: { code: "VEO_CONVERSATION_TAKEN", message },
  },
});

test("a team member takes a learner's chat over, answers and hands it back", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  // The agent is off in these tests: this one chat stands in for it.
  const at = new Date().toISOString();
  const said = (seq: number, from: string, body: string, name?: string) => ({
    seq,
    from,
    name: name ?? null,
    body,
    deleted: false,
    at,
    files: [],
  });
  const messages = [
    said(41, "person", "The video in lesson 4 stops"),
    said(42, "veo", "Here is a draft of your ticket."),
  ];
  let takenOver: object | null = null;
  let firstTry = true;
  const conversation = () => ({
    roomId: ROOM,
    person: PERSON,
    last: { from: "person", text: "The video in lesson 4 stops", at },
    takenOver,
  });
  await page.route(/\/veo-agent\/conversations/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "POST") {
      if (url.pathname.endsWith("/take-over")) {
        if (firstTry) {
          firstTry = false;
          await route.fulfill(refuse("Vikram is answering here already."));
          return;
        }
        takenOver = { name: "Admin", mine: true, since: at };
      } else if (url.pathname.endsWith("/hand-back")) {
        takenOver = null;
      } else {
        const { body } = request.postDataJSON() as { body: string };
        messages.push(said(43, "team", body, "Admin"));
      }
    }
    if (url.pathname.endsWith("/conversations")) {
      const q = url.searchParams.get("q");
      await route.fulfill(
        answer({
          conversations: q === "nobody" ? [] : [conversation()],
          nextCursor: null,
        }),
      );
      return;
    }
    await route.fulfill(
      answer({
        conversation: conversation(),
        messages: url.searchParams.has("before")
          ? [said(12, "person", "An older question")]
          : messages,
        olderBefore: url.searchParams.has("before") ? null : 41,
        cards: [],
      }),
    );
  });

  await page.goto("/support-inbox/veo");
  await expect(
    page.getByRole("heading", { level: 1, name: "Veo chats" }),
  ).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search chats" });
  await search.fill("nobody");
  await expect(page.getByText("No chat matches.")).toBeVisible();
  await search.fill("");
  await page.getByRole("button", { name: /Kavya Menon/u }).click();

  const chat = page.getByRole("region", { name: "Chat", exact: true });
  await expect(chat.getByText("The video in lesson 4 stops")).toBeVisible();
  await expect(chat.getByText("Veo is answering")).toBeVisible();
  const box = chat.getByRole("textbox", { name: "Message to Kavya Menon" });
  await expect(box).toHaveCount(0);
  await chat.getByRole("button", { name: "Older messages" }).click();
  await expect(chat.getByText("An older question")).toBeVisible();

  // A colleague was first; then the chat is free.
  await chat.getByRole("button", { name: "Take over" }).click();
  await expect(chat.getByRole("alert")).toHaveText(
    "Vikram is answering here already.",
  );
  await chat.getByRole("button", { name: "Take over" }).click();
  await expect(
    chat.getByText("You are answering. Veo is quiet."),
  ).toBeVisible();

  await box.fill("Which browser do you use?");
  // Looking elsewhere for a moment keeps what was typed.
  await page.goBack();
  await expect(box).toHaveCount(0);
  await page.goForward();
  await expect(box).toHaveValue("Which browser do you use?");
  await box.press("Enter");
  await expect(
    chat.getByRole("article", { name: "Admin (team)" }),
  ).toContainText("Which browser do you use?");
  await expect(box).toHaveValue("");

  await chat.getByRole("button", { name: "Hand back to Veo" }).click();
  await expect(chat.getByText("Veo is answering")).toBeVisible();
  await expect(box).toHaveCount(0);
});

test("a learner sees who can read the chat, and who answers", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Veo and the team",
    pricing: "free",
  });
  await academy.signInAsAdmin();
  const created = await page.request.post(
    `${API}/chat/courses/${course.id}/room`,
  );
  const { data } = (await created.json()) as { data: { room: { id: string } } };
  const roomId = data.room.id;
  let noticeSeen = false;
  let told = 0;
  await page.route(`${API}/veo-agent`, (route) =>
    route.fulfill(
      answer({
        available: true,
        agent: null,
        canEditProfile: false,
        roomId,
        canMakeTasks: false,
        ready: true,
        suggestions: [],
        noticeSeen,
        takenOver: { name: "Asha Rao" },
      }),
    ),
  );
  await page.route(`${API}/veo-agent/cards?*`, (route) =>
    route.fulfill(answer({ cards: [] })),
  );
  await page.route(`${API}/veo-agent/conversation`, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { noticeSeen?: boolean };
      if (body.noticeSeen) told += 1;
      noticeSeen = true;
    }
    await route.fulfill(answer({ roomId }));
  });

  await page.goto(`/chat/${roomId}`);
  await expect(
    page.getByText("The support team can read this chat and answer here."),
  ).toBeVisible();
  await expect(
    page.getByText("Asha Rao from the team is answering."),
  ).toBeVisible();
  await expect.poll(() => told).toBe(1);
  // It stays, and is not told of again.
  await page.reload();
  await expect(
    page.getByText("The support team can read this chat and answer here."),
  ).toBeVisible();
  expect(told).toBe(1);
});
