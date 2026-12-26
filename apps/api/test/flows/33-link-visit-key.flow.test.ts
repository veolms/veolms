/**
 * Short-link visit counts with a visit key (docs/short-links.md): the
 * address that counts a visit is public, so with SHORT_LINKS_VISIT_KEY set
 * only the website Worker, which sends the key, can add to a link's count.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

// The key is read when the API's settings load: set it before they do.
const VISIT_KEY = "flow-test-visit-key-0123456789abcdef-0123456789";
process.env.SHORT_LINKS_VISIT_KEY = VISIT_KEY;
const { grantPlatformRole } = await import("@veolms/database");
const { SYSTEM_ROLES } =
  await import("../../../../packages/database/src/seed/rbac.ts");
const { signedUpLearner, startFlowApp } = await import("./setup/flow-app.ts");

const flow = await startFlowApp();
const staffAccount = await signedUpLearner(flow, "visitkeystaff");
await grantPlatformRole(flow.database, {
  userId: staffAccount.userId,
  roleId: SYSTEM_ROLES.instructor.id,
});
const staff = flow.visitor();
await staff.signIn(staffAccount.learner.email);

interface Link {
  id: string;
  visitCount: number;
}

interface Reported {
  status: number;
  body: { error?: { code?: string } };
}

/** A visit report as the Worker sends it, with `key` in its header if given. */
async function report(id: string, key?: string): Promise<Reported> {
  return await flow
    .visitor()
    .request(
      "POST",
      "/v1/links/visits",
      { id },
      key ? { "x-veolms-links-key": key } : {},
    );
}

async function visitCount(id: string): Promise<number> {
  const list = await staff.get<{ links: Link[] }>("/v1/links");
  const link = list.body.data?.links.find((entry) => entry.id === id);
  assert.ok(link, "the link is listed");
  return link.visitCount;
}

await test("only the website Worker's report raises a link's visit count", async () => {
  const path = `/visit-key-${Date.now()}`;
  const created = await staff.post<Link>("/v1/links", {
    path,
    destination: "https://example.org/landing",
  });
  assert.ok(created.status < 300, JSON.stringify(created.body));

  // A stranger finds the link's id as the Worker does, and reports visits.
  const found = await flow
    .visitor()
    .get<{ link: { id: string } }>(
      `/v1/links/resolve?path=${encodeURIComponent(path)}`,
    );
  const id = found.body.data?.link.id;
  assert.ok(id);
  // Nor by the address a site without a Worker opens links at.
  const opened = await flow.visitor().get(`/v1/links/open${path}`);
  assert.equal(opened.status, 404);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const fake = await report(id);
    assert.equal(fake.status, 403);
    assert.equal(fake.body.error?.code, "LINK_VISIT_NOT_ALLOWED");
  }
  const wrongKey = await report(id, `${VISIT_KEY}x`);
  assert.equal(wrongKey.status, 403);
  assert.equal(await visitCount(id), 0);

  // The Worker's own report, with the key, counts once per visit.
  for (let visit = 0; visit < 2; visit += 1) {
    const real = await report(id, VISIT_KEY);
    assert.equal(real.status, 200, JSON.stringify(real.body));
  }
  assert.equal(await visitCount(id), 2);
});

await test("close", async () => {
  await flow.close();
});
