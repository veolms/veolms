/**
 * First-administrator setup on a database that holds only what the
 * migrations create, as on a new install: the migrations seed system users
 * (the assistant, the notices sender), and those must not count as "someone
 * already set this academy up".
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  AcademyBrandResponse,
  GuestHomePageResponse,
  HomePageSettingsResponse,
} from "@veolms/contracts";
import type { Kysely } from "kysely";

// Its own database, so the other flow files keep their administrator.
const base = new URL(
  process.env.FLOW_TEST_DATABASE_URL ??
    "postgresql://veolms:veolms@localhost:5433/veolms_flow_test",
);
base.pathname += "_setup";
process.env.FLOW_TEST_DATABASE_URL = base.toString();
// The name the installer was given; the setup page does not ask for it again.
process.env.ACADEMY_NAME = "Installer Academy";

const { FLOW_DATABASE_URL } = await import("./setup/flow-env.ts");
const { rebuildTestDatabase } = await import("./setup/flow-database.ts");
await rebuildTestDatabase(FLOW_DATABASE_URL, { fixtures: false });
const { startFlowApp } = await import("./setup/flow-app.ts");
const { forgetAcademy } = await import("../../src/modules/auth/index.ts");

const flow = await startFlowApp();
const setupKey = process.env.SETUP_TOKEN;

await test("a wrong setup key is refused", async () => {
  const browser = flow.visitor();
  const response = await browser.post("/v1/auth/verify-token", {
    token: "not-the-key",
  });
  assert.equal(response.status, 401);
  assert.equal(response.body.error?.code, "INVALID_SETUP_TOKEN");
});

let browser: ReturnType<typeof flow.visitor>;

await test("the first administrator is created on a new install, and setup then locks", async () => {
  browser = flow.visitor();
  assert.equal(
    (await browser.post("/v1/auth/verify-token", { token: setupKey })).status,
    200,
  );

  const registered = await browser.post("/v1/auth/creator/register", {
    name: "First Admin",
    email: "first-admin@flow.test",
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.body.error));

  // As the setup page does: no name sent, so the installer's name is used.
  const academy = await browser.post<{ name: string }>("/v1/auth/academy", {});
  assert.equal(academy.status, 200, JSON.stringify(academy.body.error));
  assert.equal(academy.body.data?.name, "Installer Academy");
  assert.equal((await browser.post("/v1/auth/setup/finish")).status, 200);

  const me = await browser.get<{ roles: string[] }>("/v1/auth/me");
  assert.equal(me.status, 200);
  assert.ok(me.body.data?.roles.includes("admin"));

  // Every visitor's pages are given this academy's name, not a built-in one.
  const shown = await flow.visitor().get<{
    academy: {
      name: string;
      companyName: string | null;
      legacyBrand: boolean;
    };
  }>("/v1/platform/public-settings");
  assert.equal(shown.body.data?.academy.name, "Installer Academy");
  assert.equal(shown.body.data?.academy.companyName, null);
  assert.equal(shown.body.data?.academy.legacyBrand, false);

  // Nor does its certificate carry anybody's signature or badge.
  const certificate = await browser.get<{
    legacySignature: boolean | null;
    legacyBadge: boolean | null;
  }>("/v1/certificates/settings");
  assert.equal(certificate.status, 200);
  assert.equal(certificate.body.data?.legacySignature, null);
  assert.equal(certificate.body.data?.legacyBadge, null);

  const again = await flow
    .visitor()
    .post("/v1/auth/verify-token", { token: setupKey });
  assert.equal(again.status, 403);
  assert.equal(again.body.error?.code, "SETUP_ALREADY_COMPLETED");

  // The welcome line holds 40 characters: a longer name leaves it out.
  const welcome = async () => {
    const editor = await browser.get<HomePageSettingsResponse>(
      "/v1/home/page-settings",
    );
    assert.equal(editor.status, 200, JSON.stringify(editor.body.error));
    return editor.body.data!.settings.hero.eyebrow;
  };
  for (const [length, named] of [
    [29, true],
    [30, false],
    [255, false],
  ] as const) {
    const name = "N".repeat(length);
    const renamed = await browser.put("/v1/academy/brand", { name });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body.error));
    const line = named ? `Welcome to ${name}` : "Welcome";
    assert.equal(await welcome(), line);
    const page = await flow
      .visitor()
      .get<GuestHomePageResponse>("/v1/home/guest-page");
    assert.equal(page.status, 200, JSON.stringify(page.body.error));
    assert.equal(page.body.data!.hero.eyebrow, line);
  }

  // The first save of anything else on the home page keeps the welcome.
  await browser.put("/v1/academy/brand", { name: "Installer Academy" });
  const hidden = await browser.post(
    "/v1/home/page-settings/discussions/11111111-1111-4111-8111-111111111111",
    { action: "hide" },
  );
  assert.equal(hidden.status, 200, JSON.stringify(hidden.body.error));
  assert.equal(await welcome(), "Welcome to Installer Academy");
});

await test("an academy set up before the update keeps the legacy branding until it is turned off", async () => {
  const admin = browser;
  const shown = async () =>
    (
      await flow
        .visitor()
        .get<{ academy: { legacyBrand: boolean } }>(
          "/v1/platform/public-settings",
        )
    ).body.data?.academy.legacyBrand;
  const welcome = async () =>
    (await flow.visitor().get<GuestHomePageResponse>("/v1/home/guest-page"))
      .body.data?.hero.eyebrow;
  const choose = async (legacyBrand: boolean) =>
    (
      await admin.put<AcademyBrandResponse>("/v1/academy/brand", {
        legacyBrand,
      })
    ).body.data?.legacyBrand;

  // A newer academy has none, and no way in.
  assert.equal(await choose(true), null);
  assert.equal(await shown(), false);

  const { up: update } =
    await import("../../../../packages/database/migrations/20261228120000-certificate-legacy-art.ts");
  await update(flow.database as unknown as Kysely<unknown>);
  forgetAcademy();
  await flow.database.deleteFrom("home_page_settings").execute();
  assert.equal(await shown(), true);
  assert.equal(await welcome(), "Welcome to ProCodrr");

  // A rename leaves the choice as it is, and the choice leaves the name.
  const renamed = await admin.put<AcademyBrandResponse>("/v1/academy/brand", {
    name: "Older Academy",
  });
  assert.equal(renamed.body.data?.legacyBrand, true);
  assert.equal(await choose(false), false);
  assert.equal(await shown(), false);
  assert.equal(await welcome(), "Welcome to Older Academy");
  assert.equal((await admin.put("/v1/academy/brand", {})).status, 400);
});

await flow.close();
