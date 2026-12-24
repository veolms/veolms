import type { APIRequestContext, Page } from "@playwright/test";

import { PORTS } from "./support/ports";
import { expect, test, type Academy, type TestLearner } from "./support/test";

const API = `http://127.0.0.1:${PORTS.api}/v1`;
const TEXT = "Lesson 3 finally makes sense";

async function call<T>(
  request: APIRequestContext,
  who: { session: TestLearner["session"] },
  method: "get" | "post" | "put" | "patch",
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

/** Asha has the course group open; Ravi wrote in it, and may have reacted. */
async function openGroup(
  page: Page,
  academy: Academy,
  request: APIRequestContext,
  raviReacts?: string,
) {
  const course = await academy.createCourse({
    title: "Double Tap Course",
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
  const admin = await academy.adminSession();
  const { room } = await call<{ room: { id: string } }>(
    request,
    admin,
    "post",
    `/chat/courses/${course.id}/room`,
  );
  const path = `/chat/rooms/${room.id}`;
  await call(request, admin, "patch", `${path}/settings`, {
    postingPolicy: "everyone",
  });
  for (const learner of [asha, ravi]) {
    await call(request, learner, "get", path);
  }
  const { message } = await call<{ message: { seq: number } }>(
    request,
    ravi,
    "post",
    `${path}/messages`,
    { clientId: crypto.randomUUID(), body: TEXT },
  );
  const messagePath = `${path}/messages/${message.seq}`;
  if (raviReacts) {
    await call(request, ravi, "put", `${messagePath}/reaction`, {
      emoji: raviReacts,
    });
  }

  await academy.signInAs(asha);
  await page.goto(`/chat/${room.id}`);
  const text = page
    .getByRole("region", { name: "Double Tap Course" })
    .getByText(TEXT);
  await expect(text).toBeVisible();
  return {
    text,
    /** The reactions under the message. */
    shown: page.getByRole("button", { name: /^\d+ reactions?:/u }),
    /** What the server holds. */
    saved: async () =>
      (
        await call<{ reactions: { emoji: string }[] }>(
          request,
          asha,
          "get",
          `${messagePath}/reactions`,
        )
      ).reactions.map((person) => person.emoji),
  };
}

test("two double taps while your own reaction is still looked up like the message and take the like back", async ({
  page,
  request,
  academy,
}) => {
  const { text, shown, saved } = await openGroup(page, academy, request, "❤️");
  await expect(shown).toHaveAccessibleName(/^1 reaction:/u);

  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/messages/*/reactions", async (route) => {
    await held;
    await route.continue();
  });
  const sent: unknown[] = [];
  page.on("request", (made) => {
    if (made.method() === "PUT" && made.url().endsWith("/reaction")) {
      sent.push((made.postDataJSON() as { emoji: unknown }).emoji);
    }
  });
  const asked = page.waitForRequest("**/messages/*/reactions");
  await text.dblclick();
  await asked;
  await text.dblclick();
  answer();

  await expect.poll(() => sent).toEqual(["👍", null]);
  await expect(shown).toHaveAccessibleName(/^1 reaction:/u);
  await expect.poll(saved).toEqual(["❤️"]);
});

test("a like and its undo that are both refused leave no reaction behind", async ({
  page,
  request,
  academy,
}) => {
  const { text, shown, saved } = await openGroup(page, academy, request);

  let refuse = () => {};
  const held = new Promise<void>((resolve) => (refuse = resolve));
  let refused = 0;
  await page.route("**/messages/*/reaction", async (route) => {
    await held;
    await route.abort();
    refused += 1;
  });
  await text.dblclick();
  await expect(shown).toHaveAccessibleName(/^1 reaction:/u);
  await text.dblclick();
  await expect(shown).toHaveCount(0);
  refuse();
  await expect.poll(() => refused).toBe(2);
  await expect(shown).toHaveCount(0);

  // The next double tap is a like, not the undo of one that never was.
  await page.unroute("**/messages/*/reaction");
  await text.dblclick();
  await expect.poll(saved).toEqual(["👍"]);
  await expect(shown).toHaveAccessibleName(/^1 reaction:/u);
});

test("a reaction refused late does not undo the later one that was saved", async ({
  page,
  request,
  academy,
}) => {
  const { text, shown, saved } = await openGroup(page, academy, request);
  const pick = async (emoji: string) => {
    await text.click({ button: "right" });
    await page.getByRole("menuitem", { name: `React ${emoji}` }).click();
  };
  await pick("❤️");
  await expect.poll(saved).toEqual(["❤️"]);

  let refuse = () => {};
  const held = new Promise<void>((resolve) => (refuse = resolve));
  let requests = 0;
  await page.route("**/messages/*/reaction", async (route) => {
    requests += 1;
    if (requests > 1) return route.continue();
    await held;
    await route.abort();
  });
  await pick("👍");
  await pick("❤️");
  await pick("👍");
  // Time for the later two to be saved first, if they do not wait their turn.
  await page.waitForTimeout(1_500);
  refuse();
  await expect.poll(() => requests).toBe(3);
  await expect.poll(saved).toEqual(["👍"]);
  await expect(shown).toHaveAccessibleName(/^1 reaction:/u);

  // The last one, a like, is yours: a double tap takes it back.
  await text.dblclick();
  await expect.poll(saved).toEqual([]);
  await expect(shown).toHaveCount(0);
});

test("a saved like stays one like when the two taps after it are refused", async ({
  page,
  request,
  academy,
}) => {
  const { text, shown, saved } = await openGroup(page, academy, request);

  const gate = () => {
    let open = () => {};
    const opened = new Promise<void>((resolve) => (open = resolve));
    return { open, opened };
  };
  const first = gate();
  const rest = gate();
  let requests = 0;
  await page.route("**/messages/*/reaction", async (route) => {
    requests += 1;
    if (requests === 1) {
      await first.opened;
      return route.continue();
    }
    await rest.opened;
    await route.abort();
  });
  await text.dblclick();
  await expect(shown).toHaveCount(1);
  await text.dblclick();
  await expect(shown).toHaveCount(0);
  // The first like is saved, and its answer comes back over the undo.
  first.open();
  await expect(shown).toHaveCount(1);
  await expect.poll(() => requests).toBe(2);
  await text.dblclick();
  rest.open();
  await expect.poll(() => requests).toBe(3);
  await expect(shown).toHaveAccessibleName(/^1 reaction:/u);
  await expect.poll(saved).toEqual(["👍"]);
});
