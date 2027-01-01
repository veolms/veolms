/**
 * Veo could not read a learner's message: the support form opens with their
 * words, leaves a report they had begun there alone, and sends the card's own
 * ticket.
 */
import { API, serverMessages } from "./support/chatFiles";
import { WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const CARD = "00000000-0000-4000-8000-000000000103";
const TICKET = "00000000-0000-4000-8000-000000000203";
const cors = {
  "access-control-allow-origin": WEB_URL,
  "access-control-allow-credentials": "true",
  "access-control-allow-methods": "GET,POST",
  "access-control-allow-headers": "content-type,x-csrf-token",
};

test("words Veo could not read are sent with the support form", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Veo is away",
    pricing: "free",
  });
  await academy.signInAsAdmin();
  const created = await page.request.post(
    `${API}/chat/courses/${course.id}/room`,
  );
  const { data } = (await created.json()) as { data: { room: { id: string } } };
  const roomId = data.room.id;
  const answer = (value: unknown, status = 200) => ({
    status,
    headers: cors,
    json: { success: true, statusCode: status, data: value },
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
  const cards: Array<Record<string, unknown>> = [];
  await page.route(`${API}/veo-agent/cards?*`, (route) =>
    route.fulfill(answer({ cards })),
  );
  await page.route(`${API}/veo-agent/cards/${CARD}/support-prefill`, (route) =>
    route.fulfill(
      answer({
        content: "The quiz jumps to the top",
        page: { path: "/courses", label: "Courses" },
        files: ["quiz.png"],
        sent: null,
      }),
    ),
  );
  const sent: unknown[] = [];
  await page.route(
    `${API}/veo-agent/cards/${CARD}/support-ticket`,
    async (route) => {
      if (route.request().method() !== "POST") {
        await route.fulfill({ status: 204, headers: cors });
        return;
      }
      sent.push(route.request().postDataJSON());
      await route.fulfill(
        answer({ id: TICKET, number: 57, leftOutFiles: [] }, 201),
      );
    },
  );

  // A report begun earlier, about something else.
  const words = page.getByRole("textbox", { name: "Describe the problem" });
  await page.goto("/support/new?type=problem");
  await words.fill("My own unfinished report");

  await page.goto(`/chat/${roomId}`);
  await page
    .getByRole("textbox", { name: "Type a message" })
    .fill("The quiz jumps to the top");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(async () => (await serverMessages(page, roomId)).length)
    .toBe(1);
  const [message] = await serverMessages(page, roomId);
  cards.push({
    id: CARD,
    roomId,
    sourceSeq: message!.seq,
    messageSeq: message!.seq,
    kind: "ask",
    state: "failed",
    draft: null,
    question: null,
    result: null,
    failure: "I could not reach the AI service. Nothing was created.",
    undoUntil: null,
    version: 1,
    createdAt: new Date().toISOString(),
  });
  await page.reload();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.getByRole("link", { name: "Open support form" }).click();

  await expect(words).toHaveText("The quiz jumps to the top");
  await expect(page).not.toHaveURL(/quiz/);
  await expect(page.getByText("quiz.png")).toBeVisible();
  await page.getByRole("radio", { name: "Something's broken" }).click();
  await words.press("End");
  await words.pressSequentially(" of the page");
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(
    page.getByRole("heading", { name: "Report sent" }),
  ).toBeVisible();
  await expect(page.getByText("#57")).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    withFiles: true,
    ticket: {
      kind: "problem",
      category: "bug",
      content: "The quiz jumps to the top of the page",
      pagePath: "/courses",
    },
  });

  await page.goto("/support/new?type=problem");
  await expect(words).toHaveText("My own unfinished report");
});
