/**
 * Platform → AI: an admin writes a help answer, approves it, and turns the
 * part that sends it on.
 */
import { API } from "./support/chatFiles";
import { WEB_URL } from "./support/ports";
import { expect, test } from "./support/test";

const cors = {
  "access-control-allow-origin": WEB_URL,
  "access-control-allow-credentials": "true",
  "access-control-allow-methods": "GET,POST,PUT",
  "access-control-allow-headers": "content-type,x-csrf-token",
};

test("an admin approves a help answer and switches it on", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  const answer = (value: unknown) => ({
    headers: cors,
    json: { success: true, statusCode: 200, data: value },
  });
  // The agent is off in these tests: these stand in for its settings.
  const features = [
    { id: "history", mode: "off" },
    { id: "ticket_matching", mode: "off" },
    { id: "help_answers", mode: "off" },
  ];
  await page.route(`${API}/veo-agent/features**`, async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const id = request.url().split("/").at(-1);
      const { mode } = request.postDataJSON() as { mode: string };
      features.find((one) => one.id === id)!.mode = mode;
    }
    await route.fulfill(answer({ features }));
  });
  // Answered too: a part that finds the agent off leaves the page, which moves
  // the rest up, and a list that is open closes with that.
  await page.route(/\/veo-agent\/overview/, (route) =>
    route.fulfill(
      answer({
        days: 7,
        tickets: 0,
        unanswered: 0,
        corrections: 0,
        failed: 0,
        costUsd: 0,
        trialCostUsd: 0,
      }),
    ),
  );
  await page.route(/\/veo-agent\/corrections/, (route) =>
    route.fulfill(answer({ waiting: [], waitingTotal: 0, approved: [] })),
  );
  const answers: Array<Record<string, unknown>> = [];
  await page.route(/\/veo-agent\/help-answers/, async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      if (request.url().endsWith("/approve")) {
        Object.assign(answers[0]!, {
          approved: true,
          approvedBy: "Admin",
          approvedAt: new Date().toISOString(),
          version: 2,
        });
      } else {
        answers.push({
          id: "00000000-0000-4000-8000-000000000104",
          draft: request.postDataJSON() as unknown,
          approved: false,
          changed: false,
          approvedBy: null,
          approvedAt: null,
          version: 1,
        });
      }
    }
    await route.fulfill(answer({ answers }));
  });

  await page.goto("/platform/ai");
  await expect(page.getByRole("heading", { name: "Veo Agent" })).toBeVisible();
  await page.getByRole("button", { name: "Write an answer" }).click();
  await page.getByLabel("What people ask").fill("Where is my certificate?");
  await page
    .getByLabel("Answer in English")
    .fill("Open Certificates in the menu, then press Download.");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft, not sent")).toBeVisible();

  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Approved by Admin")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);

  // Scrolled to first: a list that is open closes when the page scrolls.
  const help = page.getByRole("button", { name: "Send help answers: Off" });
  await help.scrollIntoViewIfNeeded();
  await expect(help).toBeInViewport({ ratio: 0.99 });
  await help.click();
  await page.getByRole("option", { name: "On for everyone" }).click();
  await expect(
    page.getByRole("button", { name: "Send help answers: On for everyone" }),
  ).toBeVisible();
});
