/** Active sessions stay hidden until email identity verification succeeds. */
import { expect, test } from "./support/test";
import { PORTS } from "./support/ports";

test("active sessions require email OTP verification", async ({
  page,
  academy,
}) => {
  const adminSession = await academy.adminSession();
  await academy.signInAs(adminSession);
  await page.goto("/settings/security");

  const sessions = page.getByRole("heading", { name: "Active sessions" });
  await expect(sessions).toBeVisible();
  await expect(page.getByText("Current", { exact: true })).toHaveCount(0);
  const verifyIdentity = page.getByRole("button", {
    name: "Verify identity to view sessions",
  });
  let verificationSendCount = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/v1/auth/sessions/verification/send"
    ) {
      verificationSendCount += 1;
    }
  });
  const sendCode = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname ===
        "/v1/auth/sessions/verification/send" &&
      response.ok(),
  );
  await verifyIdentity.click();
  await sendCode;
  await page.waitForTimeout(100);
  expect(verificationSendCount).toBe(1);

  const otpDialog = page.getByRole("dialog", { name: "Verify your identity" });
  await expect(otpDialog).toBeVisible();
  const sessionsBeforeOtp = await page.evaluate(async (apiPort) => {
    const response = await fetch(
      `http://127.0.0.1:${apiPort}/v1/auth/sessions`,
      { credentials: "include" },
    );
    return {
      status: response.status,
      body: (await response.json()) as { error?: { code?: string } },
    };
  }, PORTS.api);
  expect(sessionsBeforeOtp.status).toBe(403);
  expect(sessionsBeforeOtp.body.error?.code).toBe(
    "ACTIVE_SESSIONS_VERIFICATION_REQUIRED",
  );

  const emailCode = await academy.emailedCode("admin@flow.test");
  await otpDialog
    .getByRole("textbox", { name: "Verification code" })
    .fill(emailCode);
  await expect(otpDialog).toBeHidden();
  await expect(page.getByText("Current", { exact: true })).toBeVisible();
  const sessionsAfterOtp = await page.evaluate(async (apiPort) => {
    const response = await fetch(
      `http://127.0.0.1:${apiPort}/v1/auth/sessions`,
      { credentials: "include" },
    );
    return response.status;
  }, PORTS.api);
  expect(sessionsAfterOtp).toBe(200);
});

test("a sign-out question goes away when another account signs in in another tab", async ({
  page,
  context,
  academy,
}) => {
  const learner = await academy.signedInLearner("asked");
  await academy.onAnotherDevice(learner);
  await page.goto("/settings/security");
  await page
    .getByRole("button", { name: "Verify identity to view sessions" })
    .click();
  const otpDialog = page.getByRole("dialog", { name: "Verify your identity" });
  const sent = page.getByText("We sent a 6-digit code");
  await expect(sent).toBeVisible();
  await otpDialog
    .getByRole("textbox", { name: "Verification code" })
    .fill(await academy.emailedCode(learner.email));
  await page
    .getByRole("button", { name: "Sign out all other devices" })
    .click();
  const question = page.getByRole("dialog", {
    name: "Sign out all other devices?",
  });
  await expect(question).toBeVisible();

  const otherTab = await context.newPage();
  await context.clearCookies();
  await otherTab.goto("/");
  // Signed out there first, as anyone changing accounts is.
  await otherTab.waitForFunction(
    () => localStorage.getItem("veolms-session-present") === null,
  );
  await academy.signedInLearner("someone_else");
  await otherTab.reload();
  await expect(question).toBeHidden();
});

test("a sign-out answered just before another account signs in is not done as that account", async ({
  page,
  context,
  academy,
}) => {
  const learner = await academy.signedInLearner("answered");
  await academy.onAnotherDevice(learner);
  await page.goto("/settings/security");
  await page
    .getByRole("button", { name: "Verify identity to view sessions" })
    .click();
  await expect(page.getByText("We sent a 6-digit code")).toBeVisible();
  await page
    .getByRole("dialog", { name: "Verify your identity" })
    .getByRole("textbox", { name: "Verification code" })
    .fill(await academy.emailedCode(learner.email));
  await page
    .getByRole("button", { name: "Sign out all other devices" })
    .click();
  const question = page.getByRole("dialog", {
    name: "Sign out all other devices?",
  });
  const confirm = question.getByRole("button", { name: "Sign out all" });
  await expect(confirm).toBeVisible();
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/auth/sessions/revoke-all"))
      asked.push(request.method());
  });

  // A slow step back: what was confirmed runs only once it has arrived.
  await page.evaluate(() => {
    const back = history.back.bind(history);
    const later = window.setTimeout.bind(window) as (
      run: TimerHandler,
      ms?: number,
    ) => number;
    history.back = () => {};
    window.setTimeout = ((run: TimerHandler, ms?: number) =>
      later(run, ms === 1_000 ? 600_000 : ms)) as typeof window.setTimeout;
    Object.assign(window, { stepBack: back });
  });
  await confirm.click();
  await expect(question).toBeHidden();

  const otherTab = await context.newPage();
  await context.clearCookies();
  await otherTab.goto("/");
  await otherTab.waitForFunction(
    () => localStorage.getItem("veolms-session-present") === null,
  );
  const next = await academy.signedInLearner("not_asked");
  await otherTab.reload();
  // This tab has heard of the other account.
  await page.waitForFunction(
    (id) => sessionStorage.getItem("veolms-auth-identity")?.includes(id),
    next.userId,
    { timeout: 30_000 },
  );
  await page.evaluate(() =>
    (window as unknown as { stepBack: () => void }).stepBack(),
  );
  await page.waitForTimeout(1_500);
  expect(asked).toEqual([]);
});
