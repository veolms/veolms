/**
 * One message, two problems: Veo's cards say that they are two before
 * anything is sent, and one press puts them back together.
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

test("a learner sees that a message became two reports, and keeps them together", async ({
  page,
  academy,
}) => {
  const course = await academy.createCourse({
    title: "Two problems",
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
  // The agent is off in these tests: this chat and its cards stand in for it.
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
  let cards: Array<Record<string, unknown>> = [];
  let joined = 0;
  await page.route(`${API}/veo-agent/cards?*`, (route) =>
    route.fulfill(answer({ cards })),
  );
  await page.route(`${API}/veo-agent/cards/*/keep-together`, async (route) => {
    if (route.request().method() !== "POST") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    joined += 1;
    await route.fulfill(answer({ card: cards[0] }));
  });

  await page.goto(`/chat/${roomId}`);
  const box = page.getByRole("textbox", { name: "Type a message" });
  for (const words of ["No sound in lesson 3", "Refund has not come"]) {
    await box.fill(words);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(box).toHaveValue("");
  }
  await expect
    .poll(async () => (await serverMessages(page, roomId)).length)
    .toBe(2);
  const messages = await serverMessages(page, roomId);
  const cardOf = (number: number, title: string, state = "pending") => ({
    id: `00000000-0000-4000-8000-00000000010${number}`,
    roomId,
    sourceSeq: messages[0]!.seq,
    messageSeq: messages[number - 1]!.seq,
    kind: "ticket",
    state,
    draft: {
      kind: "ticket",
      ticketKind: "problem",
      category: "video",
      title,
      content: title,
      attachmentCount: 0,
      unsure: [],
      duplicate: null,
      priority: null,
      routing: null,
    },
    question: null,
    result: null,
    failure: null,
    undoUntil: null,
    version: 1,
    createdAt: new Date().toISOString(),
    group: { number, of: 2 },
  });
  const keep = page.getByRole("button", { name: "Keep together" });

  // One of them was cancelled: there is nothing to put together any more.
  cards = [cardOf(1, "No sound"), cardOf(2, "Refund missing", "cancelled")];
  await page.reload();
  await expect(page.getByText(/2 separate requests/)).toBeVisible();
  await expect(keep).toHaveCount(0);

  cards = [cardOf(1, "No sound"), cardOf(2, "Refund missing")];
  await page.reload();
  await expect(page.getByText("2 of 2 from your message.")).toBeVisible();
  await expect(keep).toHaveCount(1);
  await keep.click();
  await expect(
    page.getByRole("button", { name: "Putting together…" }),
  ).toBeDisabled();
  expect(joined).toBe(1);
  // Nothing else is done with either of them meanwhile.
  for (const confirm of await page
    .getByRole("button", { name: /^(?:Confirm|Create ticket|Send)/u })
    .all()) {
    if (/Send$/u.test((await confirm.innerText()).trim())) continue;
    await expect(confirm).toBeDisabled();
  }

  const { group: _none, ...one } = cardOf(1, "No sound, and a refund");
  cards = [{ ...one, version: 2 }, cardOf(2, "Refund missing", "cancelled")];
  await page.reload();
  await expect(page.getByText("No sound, and a refund")).toBeVisible();
  await expect(page.getByText(/separate requests/)).toHaveCount(0);
});
