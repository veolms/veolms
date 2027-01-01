/**
 * Platform → AI: an admin sees how Veo does, approves an example from what
 * the team corrected, and stops using it again.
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
const answer = (value: unknown) => ({
  headers: cors,
  json: { success: true, statusCode: 200, data: value },
});

test("an admin lets Veo learn from a correction, and takes it back", async ({
  page,
  academy,
}) => {
  await academy.signInAsAdmin();
  // The agent is off in these tests: these stand in for it.
  await page.route(`${API}/veo-agent/features**`, (route) =>
    route.fulfill(
      answer({ features: [{ id: "correction_examples", mode: "off" }] }),
    ),
  );
  await page.route(`${API}/veo-agent/help-answers**`, (route) =>
    route.fulfill(answer({ answers: [] })),
  );
  await page.route(/\/veo-agent\/overview/, (route) => {
    const days = Number(
      new URL(route.request().url()).searchParams.get("days"),
    );
    return route.fulfill(
      answer({
        days,
        tickets: days === 7 ? 12 : 48,
        unanswered: 3,
        corrections: 2,
        failed: 0,
        costUsd: 0.0123,
        trialCostUsd: 0,
      }),
    );
  });
  const correction = {
    id: "00000000-0000-4000-8000-000000000107",
    ticket: {
      id: "00000000-0000-4000-8000-000000000207",
      number: 1042,
      title: "Asha paid twice",
      kind: "problem",
    },
    changedAt: new Date().toISOString(),
    changedBy: "Flow Admin",
    oldCategory: "video",
    newCategory: "payment",
    owner: null,
    example: "someone paid twice",
    version: 1,
  };
  let state: "waiting" | "approved" | "gone" = "waiting";
  await page.route(/\/veo-agent\/corrections/, async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      if (request.url().endsWith("/approve")) {
        const { example } = request.postDataJSON() as { example: string };
        if (/asha/i.test(example)) {
          await route.fulfill({
            status: 400,
            headers: cors,
            json: {
              success: false,
              statusCode: 400,
              error: {
                code: "VEO_EXAMPLE_PERSONAL",
                message: "Take out names first.",
              },
            },
          });
          return;
        }
        correction.example = example;
        correction.version += 1;
        state = "approved";
      } else {
        state = "gone";
      }
    }
    await route.fulfill(
      answer({
        waiting: state === "waiting" ? [correction] : [],
        waitingTotal: state === "waiting" ? 1 : 0,
        approved: state === "approved" ? [correction] : [],
      }),
    );
  });

  await page.goto("/platform/ai");
  const tickets = page.getByRole("definition").filter({ hasText: /^12$/ });
  await expect(tickets).toBeVisible();
  await expect(page.getByText("$0.0123")).toBeVisible();

  await expect(page.getByText("Video → Payment")).toBeVisible();
  const example = page.getByLabel("Example for #1042");
  await expect(example).toHaveValue("someone paid twice");
  const approve = page.getByRole("button", { name: "Approve" });
  await example.fill("Asha paid twice by UPI");
  await approve.click();
  await expect(page.getByText("Take out names first.")).toBeVisible();
  // What was typed is still there to change.
  await expect(example).toHaveValue("Asha paid twice by UPI");
  await example.fill("I paid twice by UPI");
  await approve.click();

  const used = page.getByRole("list", { name: "Examples Veo uses" });
  await expect(used.getByText("I paid twice by UPI")).toBeVisible();
  await expect(page.getByText("Nothing to look at right now.")).toBeVisible();
  await used
    .getByRole("button", { name: "Stop using: I paid twice by UPI" })
    .click();
  await expect(used).toHaveCount(0);
});
