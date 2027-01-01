/**
 * Support inbox: Veo puts a draft in a team member's empty reply box. It is
 * theirs to change, and nothing goes to the learner until they send it.
 */
import { API } from "./support/chatFiles";
import { WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const cors = {
  "access-control-allow-origin": WEB_URL,
  "access-control-allow-credentials": "true",
  "access-control-allow-methods": "GET,POST",
  "access-control-allow-headers": "content-type,x-csrf-token",
};

test("a team member changes Veo's draft and sends it", async ({
  page,
  context,
  academy,
}) => {
  await academy.signedInLearner("draft_reader");
  const reported = await context.request.post(`${API}/support/tickets`, {
    data: {
      kind: "problem",
      category: "video",
      content: "The video keeps buffering",
    },
  });
  expect(reported.status()).toBe(201);
  const { data: ticket } = (await reported.json()) as { data: { id: string } };
  await context.clearCookies();
  await academy.signInAsAdmin();

  const answer = (value: unknown) => ({
    headers: cors,
    json: { success: true, statusCode: 200, data: value },
  });
  // The agent is off in these tests: these stand in for it.
  await page.route(`${API}/veo-agent`, (route) =>
    route.fulfill(
      answer({
        available: true,
        agent: null,
        canEditProfile: false,
        canDraftReplies: true,
        roomId: null,
        canMakeTasks: false,
        ready: true,
        suggestions: [],
      }),
    ),
  );
  let usable = false;
  await page.route(
    `${API}/veo-agent/tickets/${ticket.id}/draft-reply`,
    async (route) => {
      if (route.request().method() !== "POST") {
        await route.fulfill({ status: 204, headers: cors });
      } else if (usable) {
        await route.fulfill(answer({ reply: "Which browser do you use?" }));
      } else {
        await route.fulfill({
          status: 422,
          headers: cors,
          json: {
            success: false,
            statusCode: 422,
            error: {
              code: "VEO_AGENT_NO_DRAFT",
              message: "Veo could not write a good draft for this one.",
            },
          },
        });
      }
    },
  );
  const messages = async () => {
    const response = await context.request.get(
      `${API}/support/tickets/${ticket.id}`,
    );
    return await response.text();
  };

  await page.goto(`/support-inbox?ticket=${ticket.id}`);
  const panel = page.locator('[aria-label="Report details"]');
  const ask = panel.getByRole("button", { name: "Draft a reply with Veo" });
  await ask.click();
  await expect(panel.getByRole("alert")).toHaveText(
    "Veo could not write a good draft for this one.",
  );

  usable = true;
  await ask.click();
  const box = panel.getByRole("textbox", { name: /reply/iu });
  await expect(box).toHaveText("Which browser do you use?");
  await expect(panel.getByText(/Veo wrote this draft/u)).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  // It never writes over what is in the box, and it sent nothing.
  await expect(ask).toHaveCount(0);
  expect(await messages()).not.toContain("Which browser");

  await box.press("End");
  await box.pressSequentially(" Chrome or Safari?");
  await panel.getByRole("button", { name: /^Send/u }).click();
  // An empty box shows what to write there.
  await expect(box).not.toContainText("Which browser");
  await expect
    .poll(messages)
    .toContain("Which browser do you use? Chrome or Safari?");
  await expect(panel.getByText(/Veo wrote this draft/u)).toHaveCount(0);
});
