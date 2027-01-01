/**
 * Veo's card for words about a ticket that is already there: which ticket,
 * that a resolved one opens again, and a way out when it is something else.
 */
import { API, serverMessages } from "./support/chatFiles";
import { WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const cors = {
  "access-control-allow-origin": WEB_URL,
  "access-control-allow-credentials": "true",
  "access-control-allow-methods": "GET,POST,PATCH",
  "access-control-allow-headers": "content-type,x-csrf-token",
};

test("a learner sees which ticket their words go to, and can say it is another problem", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Talk to Veo",
    pricing: "free",
  });
  await academy.signInAsAdmin();
  const created = await page.request.post(
    `${API}/chat/courses/${course.id}/room`,
  );
  const { data } = (await created.json()) as { data: { room: { id: string } } };
  const roomId = data.room.id;
  const answer = (value: unknown) => ({
    headers: cors,
    json: { success: true, statusCode: 200, data: value },
  });
  // The agent is off in these tests: this chat and its card stand in for it.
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
      }),
    ),
  );
  let card: Record<string, unknown> | null = null;
  const edits: unknown[] = [];
  await page.route(`${API}/veo-agent/cards?*`, (route) =>
    route.fulfill(answer({ cards: card ? [card] : [] })),
  );
  await page.route(`${API}/veo-agent/cards/*`, async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    edits.push(route.request().postDataJSON());
    const { target: _gone, ...draft } = card!.draft as Record<string, unknown>;
    card = { ...card, draft: { ...draft, title: "Still stops" }, version: 2 };
    await route.fulfill(answer({ card }));
  });

  await page.goto(`/chat/${roomId}`);
  await page
    .getByRole("textbox", { name: "Type a message" })
    .fill("Still stops at minute two");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(async () => (await serverMessages(page, roomId)).length)
    .toBe(1);
  await expect(page.getByText("Veo is reading…")).toBeVisible();
  const [message] = await serverMessages(page, roomId);
  card = {
    id: "00000000-0000-4000-8000-000000000102",
    roomId,
    sourceSeq: message!.seq,
    messageSeq: message!.seq,
    kind: "ticket",
    state: "pending",
    draft: {
      kind: "ticket",
      ticketKind: "problem",
      category: "video",
      title: "Video stops",
      content: "Still stops at minute two",
      attachmentCount: 0,
      unsure: [],
      duplicate: null,
      priority: null,
      routing: null,
      target: { number: 42, path: "/support/x", reopens: true },
    },
    question: null,
    result: null,
    failure: null,
    undoUntil: null,
    version: 1,
    createdAt: new Date().toISOString(),
  };
  await page.reload();

  await expect(page.getByText("Reopen ticket #42")).toBeVisible();
  await expect(
    page.getByText("It was resolved. Sending this opens it again."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Reopen and send" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Different problem" }).click();
  await expect(page.getByText("Reopen ticket #42")).toHaveCount(0);
  await expect(page.getByText("Support ticket to send")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm" })).toBeVisible();
  expect(edits).toEqual([{ newTicket: true }]);
});
