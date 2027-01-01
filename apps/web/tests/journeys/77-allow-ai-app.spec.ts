/**
 * Letting an AI app in: the app (Claude, Codex, Gemini) opens /connect in the
 * browser, a staff person sees who asks, proves it is them with a code and
 * presses Allow, and the browser goes back to the app with a one-time code.
 */
import type { Page } from "@playwright/test";

import { PORTS } from "./support/ports";
import { expect, test } from "./support/test";

const RETURN_ADDRESS = "http://localhost:7777/oauth/callback";
const STATE = "app&state=1";

/** The app on this computer: it answers its return address itself. */
async function openAppRequest(page: Page, more: Record<string, string> = {}) {
  await page.route(`${RETURN_ADDRESS}**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<h1>Back in the app</h1>",
    }),
  );
  const registered = await page.request.post(
    `http://127.0.0.1:${PORTS.api}/oauth/register`,
    {
      data: {
        client_name: "Gemini CLI MCP Client",
        redirect_uris: [RETURN_ADDRESS],
      },
    },
  );
  const { client_id } = (await registered.json()) as { client_id: string };
  const query = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: RETURN_ADDRESS,
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
    resource: `http://127.0.0.1:${PORTS.api}/mcp`,
    state: STATE,
    ...more,
  });
  await page.goto(`/connect?${query}`);
}

const allowHeading = (page: Page) =>
  page.getByRole("heading", { name: "Allow this app to use ProCodrr?" });

test("a staff person types a code, presses Allow and lands back in the app", async ({
  page,
  academy,
}) => {
  const person = await academy.signedInAiAppStaff();
  await openAppRequest(page);
  await expect(allowHeading(page)).toBeVisible();
  await expect(page.getByText("Unverified app")).toBeVisible();

  const answers: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/ai-connections/consent"))
      answers.push(request.postData() ?? "");
  });
  const allow = page.getByRole("button", { name: "Allow", exact: true });
  const code = page.getByRole("textbox", {
    name: "Code from your authenticator app",
  });
  await expect(allow).toBeDisabled();
  await code.fill("000000");
  await allow.click();
  await expect(page.getByText("That code is not right.")).toBeVisible();

  // The sixth number alone sends nothing: only Allow does.
  answers.length = 0;
  await code.fill(await academy.authenticatorCode(person));
  await expect(allow).toBeEnabled();
  await page.waitForTimeout(500);
  expect(answers).toEqual([]);

  await allow.click();
  await expect(
    page.getByRole("heading", { name: "Back in the app" }),
  ).toBeVisible();
  const back = new URL(page.url());
  expect(back.origin + back.pathname).toBe(RETURN_ADDRESS);
  expect(back.searchParams.get("state")).toBe(STATE);
  expect(back.searchParams.get("code")?.length ?? 0).toBeGreaterThan(0);
});

test("Cancel sends the person back with nothing allowed", async ({
  page,
  academy,
}) => {
  await academy.signedInAiAppStaff("aicancel");
  await openAppRequest(page);
  await page.getByRole("button", { name: "Cancel" }).click();

  await expect(
    page.getByRole("heading", { name: "Back in the app" }),
  ).toBeVisible();
  const back = new URL(page.url());
  expect(back.searchParams.get("error")).toBe("access_denied");
  expect(back.searchParams.has("code")).toBe(false);
});

test("a signed-out person signs in first and comes back to the app's request", async ({
  page,
  academy,
}) => {
  await academy.signedInAiAppStaff("aiswitchon");
  await page.context().clearCookies();
  const learner = await academy.createLearner("aisignedout");
  await openAppRequest(page);

  const signIn = page.getByRole("dialog");
  await signIn.getByRole("textbox", { name: "Email" }).fill(learner.email);
  await signIn.getByRole("button", { name: "Continue with email" }).click();
  await expect(
    signIn.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Verification code" })
    .fill(await academy.emailedCode(learner.email));

  // A learner may not let an app in, and is told so.
  await expect(
    page.getByRole("heading", { name: "Connected apps are for staff" }),
  ).toBeVisible();
  const address = new URL(page.url());
  expect(address.pathname).toBe("/connect");
  expect(address.searchParams.get("state")).toBe(STATE);
});

test("a request with a return address the app never registered leads nowhere", async ({
  page,
  academy,
}) => {
  await academy.signedInAiAppStaff("aibad");
  await openAppRequest(page, { redirect_uri: "https://evil.example/steal" });

  await expect(
    page.getByRole("heading", { name: "This request is not valid" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await page.getByRole("link", { name: "Go to ProCodrr" }).click();
  await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/u);
});
