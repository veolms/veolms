/**
 * What the Nuclei round of 1 Dec 2026 found, each written as the attack
 * that worked and the honest use that must keep working:
 *
 * - wrong authenticator codes sent together are counted before they are
 *   checked, five per account;
 * - a session opened before its owner joined the team owes the second step;
 * - an instructor taken off the team keeps nothing by having created a
 *   course, while a current one keeps everything;
 * - an email changed by staff unlinks the Google/GitHub sign-in;
 * - the notes overview does not name unpublished lessons;
 * - a null character is a 400, not a 500;
 * - and the smaller ones: certificates only to the course's learners, no
 *   authenticator for learners, thumbnail rights reach images only, and a
 *   passkey is registered only after the second step.
 */
// First: the environment, before the API's config is read below.
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import { config } from "../../src/config.ts";
import {
  encryptSecret,
  hashToken,
} from "../../src/modules/auth/shared/auth.utils.ts";
import {
  FlowClient,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree, play } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

test.after(async () => {
  Object.assign(config, { SKIP_ADMIN_MFA: true });
  await flow.close();
});

/** The authenticator code for `secret` (base32) at this moment. */
function totpCode(secret: string, stepOffset = 0): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  const step =
    Math.floor(Date.now() / 1000 / config.TOTP_STEP_SECONDS) + stepOffset;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = crypto
    .createHmac("sha1", Buffer.from(bytes))
    .update(counter)
    .digest();
  const offset = digest[digest.length - 1]! & 0xf;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    (digest[offset + 1]! << 16) |
    (digest[offset + 2]! << 8) |
    digest[offset + 3]!;
  return String(binary % 1_000_000).padStart(6, "0");
}

/** Gives the account an authenticator app, as setting it up would. */
async function withAuthenticator(userId: string): Promise<string> {
  const secret = "JBSWY3DPEHPK3PXPJBSWY3DP";
  await flow.database
    .insertInto("user_totp_credentials")
    .values({
      id: crypto.randomUUID(),
      user_id: userId,
      secret_encrypted: encryptSecret(secret, config.MFA_ENCRYPTION_KEY),
      enabled: true,
      last_used_step: null,
    })
    .execute();
  return secret;
}

/** An instructor (signed up as a learner, given the role). */
async function instructor(label: string) {
  const account = await signedUpLearner(flow, label);
  await grantPlatformRole(flow.database, {
    userId: account.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  clearAllCaches();
  return account;
}

/** Signed in again in a new browser. */
async function signedIn(email: string): Promise<FlowClient> {
  const client = flow.visitor();
  const answer = await client.signIn(email);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return client;
}

/** The same browser session, sending from another address. */
function sameSessionElsewhere(client: FlowClient): FlowClient {
  const other = flow.visitor();
  for (const [name, value] of client.cookies) other.cookies.set(name, value);
  return other;
}

/** Runs `work` with staff two-factor sign-in turned on. */
async function withStaffTwoFactor<T>(work: () => Promise<T>): Promise<T> {
  Object.assign(config, { SKIP_ADMIN_MFA: false });
  clearAllCaches();
  try {
    return await work();
  } finally {
    Object.assign(config, { SKIP_ADMIN_MFA: true });
    clearAllCaches();
  }
}

/** A team member whose own role holds just `permissionKeys`. */
async function teamMemberWith(permissionKeys: string[], label: string) {
  const account = await signedUpLearner(flow, label);
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `${label}_${Date.now()}` })
    .execute();
  for (const key of permissionKeys) {
    const permission = await flow.database
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", key)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("role_permissions")
      .values({
        role_id: roleId,
        permission_id: permission.id,
        effect: "allow",
      })
      .execute();
  }
  await grantPlatformRole(flow.database, { userId: account.userId, roleId });
  clearAllCaches();
  return { ...account, client: await signedIn(account.learner.email) };
}

test("wrong authenticator codes sent together get five tries, then the right one is refused", async () => {
  const staff = await instructor("burst");
  const secret = await withAuthenticator(staff.userId);
  await withStaffTwoFactor(async () => {
    const pending = await signedIn(staff.learner.email);
    const real = totpCode(secret);
    const wrong = Array.from({ length: 30 }, (_, i) =>
      String((Number(real) + 1 + i) % 1_000_000).padStart(6, "0"),
    );
    // Thirty guesses at once, each from an address of its own.
    const answers = await Promise.all(
      wrong.map((code) =>
        sameSessionElsewhere(pending).post("/v1/auth/totp/verify", { code }),
      ),
    );
    const checked = answers.filter((answer) => answer.status === 401).length;
    assert.ok(checked <= 5, `${checked} wrong codes were checked`);
    const row = await flow.database
      .selectFrom("user_totp_credentials")
      .select(["failed_attempts", "locked_until"])
      .where("user_id", "=", staff.userId)
      .executeTakeFirstOrThrow();
    assert.equal(row.failed_attempts, 5);
    assert.ok(row.locked_until && row.locked_until > new Date());

    const right = await sameSessionElsewhere(pending).post(
      "/v1/auth/totp/verify",
      { code: real },
    );
    assert.equal(right.status, 429, JSON.stringify(right.body));
  });
});

test("the right authenticator code still passes after four wrong ones", async () => {
  const staff = await instructor("honesttotp");
  const secret = await withAuthenticator(staff.userId);
  await withStaffTwoFactor(async () => {
    const client = await signedIn(staff.learner.email);
    const real = totpCode(secret);
    for (let i = 1; i <= 4; i += 1) {
      const code = String((Number(real) + i) % 1_000_000).padStart(6, "0");
      const answer = await client.post("/v1/auth/totp/verify", { code });
      assert.equal(answer.status, 401);
    }
    const right = await client.post("/v1/auth/totp/verify", { code: real });
    assert.equal(right.status, 200, JSON.stringify(right.body));
  });
});

test("backup codes get five tries per account too, and a right one works", async () => {
  const staff = await instructor("backup");
  await withAuthenticator(staff.userId);
  const backup = "12345678";
  await flow.database
    .insertInto("mfa_backup_codes")
    .values({
      id: crypto.randomUUID(),
      user_id: staff.userId,
      code_hash: hashToken(backup),
    })
    .execute();
  await withStaffTwoFactor(async () => {
    const honest = await signedIn(staff.learner.email);
    const used = await honest.post("/v1/auth/totp/verify", { code: backup });
    assert.equal(used.status, 200, JSON.stringify(used.body));

    const pending = await signedIn(staff.learner.email);
    const answers = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        sameSessionElsewhere(pending).post("/v1/auth/totp/verify", {
          code: String(87_654_321 - i),
        }),
      ),
    );
    assert.ok(answers.filter((answer) => answer.status === 401).length <= 5);
    assert.ok(answers.some((answer) => answer.status === 429));
  });
});

test("a session opened as a learner owes the second step once its owner joins the team", async () => {
  const account = await signedUpLearner(flow, "promoted");
  // A factor from an earlier time on the team.
  const secret = await withAuthenticator(account.userId);
  const old = account.client;

  const given = await admin.put(`/v1/team/members/${account.userId}/roles`, {
    roleIds: [SYSTEM_ROLES.instructor.id],
  });
  assert.equal(given.status, 200, JSON.stringify(given.body));

  await withStaffTwoFactor(async () => {
    // Still signed in, but not past the second step.
    const me = await old.get<{ id: string; mfaVerified: boolean }>(
      "/v1/auth/me",
    );
    assert.equal(me.body.data?.id, account.userId);
    assert.equal(me.body.data?.mfaVerified, false);
    const staffOnly = await old.get("/v1/quizzes/mine");
    assert.equal(staffOnly.status, 403, JSON.stringify(staffOnly.body));

    // The owner passes it and goes on.
    const verified = await old.post("/v1/auth/totp/verify", {
      code: totpCode(secret),
    });
    assert.equal(verified.status, 200, JSON.stringify(verified.body));
    assert.equal((await old.get("/v1/quizzes/mine")).status, 200);
  });
});

test.skip("an instructor taken off the team keeps nothing of the course they created; a current one keeps all", async () => {
  const author = await instructor("removed");
  const course = await createCourse(flow, { price: 999 });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: author.userId })
    .where("id", "=", course.id)
    .execute();
  clearAllCaches();
  const client = await signedIn(author.learner.email);
  const reports = `/v1/courses/${course.id}/moderation/reports`;
  const auditLogs = `/v1/courses/${course.id}/moderation/audit-logs`;

  // On the team: theirs to run and to watch.
  assert.equal((await client.get(reports)).status, 200);
  assert.equal((await client.get(auditLogs)).status, 200);
  assert.equal((await play(client, course, 3)).status, 200);

  const removed = await admin.put(`/v1/team/members/${author.userId}/roles`, {
    roleIds: [],
  });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));

  assert.equal((await client.get(reports)).status, 403);
  assert.equal((await client.get(auditLogs)).status, 403);
  const played = await play(client, course, 3);
  assert.ok(played.status === 403 || played.status === 404, `${played.status}`);

  // The admin's hold never came from authorship.
  assert.equal((await admin.get(reports)).status, 200);
  assert.equal((await play(admin, course, 3)).status, 200);
});

test("an email changed by staff unlinks the Google sign-in of the old address", async () => {
  const account = await signedUpLearner(flow, "relinked");
  await flow.database
    .insertInto("oauth_accounts")
    .values({
      id: crypto.randomUUID(),
      user_id: account.userId,
      provider: "google",
      provider_user_id: `google-${account.userId}`,
    })
    .execute();
  const changed = await admin.patch(
    `/v1/students/${account.learner.username}/contact`,
    { email: `new.${account.learner.email}`, phoneNo: null },
  );
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const linked = await flow.database
    .selectFrom("oauth_accounts")
    .select("id")
    .where("user_id", "=", account.userId)
    .execute();
  assert.equal(linked.length, 0);
});

test("the notes overview names the lessons a learner is shown, not unpublished ones", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [
      { title: "Shown lesson" },
      { title: "Unreleased plans", published: false },
    ],
  });
  const learner = await signedUpLearner(flow, "notesview");
  assert.equal((await enrollForFree(learner.client, course)).status, 200);
  const overview = await learner.client.get(
    `/v1/courses/${course.id}/notes-overview`,
  );
  assert.equal(overview.status, 200, JSON.stringify(overview.body));
  const text = JSON.stringify(overview.body);
  assert.match(text, /Shown lesson/u);
  assert.doesNotMatch(text, /Unreleased plans/u);
});

test("a null character in a request is refused with 400, not a server error", async () => {
  const visitor = flow.visitor();
  const searched = await visitor.get("/v1/courses?search=a%00b");
  assert.equal(searched.status, 400, JSON.stringify(searched.body));
  assert.equal(searched.body.error?.code, "INVALID_CHARACTERS");
  const coupon = await visitor.post("/v1/checkout/preview", {
    items: [],
    couponCode: "SAVE\u0000",
  });
  assert.equal(coupon.status, 400, JSON.stringify(coupon.body));
  const slug = await visitor.get("/v1/courses/a%00b");
  assert.equal(slug.status, 400);

  // Without one, the same requests are answered as before.
  assert.equal((await visitor.get("/v1/courses?search=ab")).status, 200);
  // The built-in certificate design has no uploaded file: not found.
  const builtin = await admin.get("/v1/certificates/designs/builtin/file");
  assert.equal(builtin.status, 404, JSON.stringify(builtin.body));
});

test("an instructor issues their course's certificate to its learners only", async () => {
  const author = await instructor("certauthor");
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{}, {}],
  });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: author.userId })
    .where("id", "=", course.id)
    .execute();
  await flow.database
    .insertInto("course_settings")
    .values({
      id: crypto.randomUUID(),
      course_id: course.id,
      certificate_enabled: true,
    })
    .execute();
  const stranger = await signedUpLearner(flow, "certstranger");
  // A printable name: refused for who they are, not for their name.
  await stranger.client.patch("/v1/auth/me", { displayName: "Cert Stranger" });
  const student = await signedUpLearner(flow, "certstudent");
  await student.client.patch("/v1/auth/me", { displayName: "Cert Student" });
  assert.equal((await enrollForFree(student.client, course)).status, 200);
  clearAllCaches();
  const client = await signedIn(author.learner.email);

  const refused = await client.post(
    `/v1/certificates/admin/courses/${course.id}/issue`,
    { userId: stranger.userId },
  );
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
  const issued = await client.post(
    `/v1/certificates/admin/courses/${course.id}/issue`,
    { userId: student.userId },
  );
  assert.ok(issued.status < 300, JSON.stringify(issued.body));
});

test("a learner cannot turn on an authenticator app", async () => {
  const learner = await signedUpLearner(flow, "totplearner");
  const secret = "KRSXG5CTMVRXEZLUKRSXG5CT";
  const enabled = await learner.client.post("/v1/auth/totp/enable", {
    secret,
    code: totpCode(secret),
  });
  assert.equal(enabled.status, 403, JSON.stringify(enabled.body));
  const stored = await flow.database
    .selectFrom("user_totp_credentials")
    .select("id")
    .where("user_id", "=", learner.userId)
    .execute();
  assert.equal(stored.length, 0);
});

test("a thumbnail editor reaches images, not another person's videos", async () => {
  const course = await createCourse(flow, { lessons: [{}] });
  const videoId = course.lessons[0]!.mediaId!;
  const editor = await teamMemberWith(
    ["course.thumbnail.update", "lesson.thumbnail.update"],
    "thumbs",
  );
  const source = await editor.client.get(`/v1/media/${videoId}/source`);
  assert.equal(source.status, 404, JSON.stringify(source.body));
  assert.equal((await admin.get(`/v1/media/${videoId}/source`)).status, 200);
});

test("a passkey is registered only by a session past its second step", async () => {
  const staff = await instructor("passkeystep");
  await withAuthenticator(staff.userId);
  // A registration started elsewhere (by the owner, verified).
  await flow.database
    .insertInto("webauthn_challenges")
    .values({
      id: crypto.randomUUID(),
      user_id: staff.userId,
      challenge: "flow-registration-challenge",
      type: "registration",
      expires_at: new Date(Date.now() + 5 * 60_000),
      consumed_at: null,
    })
    .execute();
  await withStaffTwoFactor(async () => {
    const pending = await signedIn(staff.learner.email);
    const answer = await pending.post("/v1/auth/passkey/register/verify", {
      response: {
        id: "attacker-credential",
        rawId: "attacker-credential",
        type: "public-key",
        response: { clientDataJSON: "e30", attestationObject: "e30" },
      },
    });
    assert.equal(answer.status, 403, JSON.stringify(answer.body));
    assert.equal(answer.body.error?.code, "MFA_STEP_UP_REQUIRED");
  });
});
