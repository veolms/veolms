import assert from "node:assert/strict";
import { test } from "node:test";

import { FlowClient, signedUpLearner, startFlowApp } from "./setup/flow-app.ts";

/**
 * A sign-in code allows five wrong guesses. Guesses that arrive together
 * must still be judged one after another: checking a guess and counting it
 * used to be separate statements, so every guess of a parallel burst was
 * checked before any was counted, and an attacker had as many tries per
 * code as they could send at once.
 */
const flow = await startFlowApp();

function wrongCodes(count: number, real: string): string[] {
  return Array.from({ length: count + 1 }, (_, i) => String(200000 + i))
    .filter((code) => code !== real)
    .slice(0, count);
}

await test("a burst of wrong guesses, each from its own address, gets five tries: the right code sent last in the burst is refused", async () => {
  for (let round = 0; round < 5; round += 1) {
    const { learner } = await signedUpLearner(flow, `burst${round}`);
    await flow.visitor().post("/v1/auth/otp/send", { email: learner.email });
    const real = flow.email.lastCodeFor(learner.email);

    // One burst: 40 wrong guesses and, last of all, the right code.
    const burst = await Promise.all([
      ...wrongCodes(40, real).map((code) =>
        flow.visitor().post("/v1/auth/login", { email: learner.email, code }),
      ),
      flow
        .visitor()
        .post("/v1/auth/login", { email: learner.email, code: real }),
    ]);
    const right = burst.at(-1)!;
    const answers = burst.slice(0, -1);

    assert.ok(answers.every((answer) => answer.status === 401));
    assert.equal(right.status, 401, `round ${round}: the code was retired`);
    assert.equal(right.body.error?.code, "INVALID_CODE");

    const codes = await flow.database
      .selectFrom("otp_codes")
      .select(["attempts", "consumed_at"])
      .where("identifier", "=", learner.email.toLowerCase())
      .where("purpose", "=", "login")
      .execute();
    assert.ok(
      codes.every((code) => code.attempts <= 5),
      "no code is charged more than five guesses",
    );
    assert.ok(codes.every((code) => code.consumed_at !== null));
  }
});

await test("the right code still signs in after four wrong guesses, and only once", async () => {
  const { learner } = await signedUpLearner(flow, "four");
  await flow.visitor().post("/v1/auth/otp/send", { email: learner.email });
  const real = flow.email.lastCodeFor(learner.email);
  for (const code of wrongCodes(4, real)) {
    const wrong = await flow
      .visitor()
      .post("/v1/auth/login", { email: learner.email, code });
    assert.equal(wrong.status, 401);
  }
  // The same right code from ten browsers at once: one of them signs in.
  const attempts = await Promise.all(
    Array.from({ length: 10 }, () =>
      flow
        .visitor()
        .post("/v1/auth/login", { email: learner.email, code: real }),
    ),
  );
  assert.equal(attempts.filter((answer) => answer.status === 200).length, 1);
});

await test("addresses of one IPv6 /64 are one requester for the daily code allowances", async () => {
  const { learner } = await signedUpLearner(flow, "v6");
  for (let i = 0; i < 3; i += 1) {
    // The same home connection, a new address each time.
    const address = `2409:40c1:3109:ab:${(i + 1).toString(16)}::9`;
    const sent = await new FlowClient(flow.app, flow.email, address).post(
      "/v1/auth/otp/send",
      { email: learner.email },
    );
    assert.equal(sent.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 1_050));
  }
  const rows = await flow.database
    .selectFrom("otp_codes")
    .select("requester_ip")
    .where("identifier", "=", learner.email.toLowerCase())
    .where("purpose", "=", "login")
    .execute();
  assert.equal(rows.length, 3);
  assert.deepEqual(
    [...new Set(rows.map((row) => row.requester_ip))],
    ["2409:40c1:3109:ab::/64"],
  );
});

await test("strangers using up an inbox's daily codes do not lock its owner out", async () => {
  const owner = await signedUpLearner(flow, "lockout");
  const email = owner.learner.email;
  // Thirty requests from thirty strangers: the ceiling for one inbox.
  for (let i = 0; i < 30; i += 1) {
    const sent = await flow.visitor().post("/v1/auth/otp/send", { email });
    assert.equal(sent.status, 200, `stranger ${i + 1}`);
    await new Promise((resolve) => setTimeout(resolve, 1_050));
  }
  const stranger = await flow.visitor().post("/v1/auth/otp/send", { email });
  assert.equal(stranger.status, 429);
  assert.equal(stranger.body.error?.code, "DAILY_LIMIT_EXCEEDED");

  // The owner, on the connection they signed up from, still gets a code
  // and signs in with it.
  const home = new FlowClient(flow.app, flow.email, owner.client.address);
  const signedIn = await home.signIn(email);
  assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body.error));
  assert.equal(await home.whoAmI(), owner.userId);
});

await flow.close();
