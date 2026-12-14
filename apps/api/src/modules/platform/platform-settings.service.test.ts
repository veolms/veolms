import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import {
  DEFAULT_AFFILIATE_PROGRAM_SETTINGS,
  DEFAULT_PLATFORM_BRANDING_SETTINGS,
  DEFAULT_PLATFORM_INVOICE_SETTINGS,
  DEFAULT_PLATFORM_LEGAL_SETTINGS,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely, RawBuilder } from "kysely";

import { config } from "../../config.ts";
import {
  createPlatformSettingsService,
  PHONE_VERIFICATION_NEW_ACCOUNTS_FROM,
} from "./platform-settings.service.ts";

/**
 * Stands in for the database the repository talks to: the single settings
 * row, read whole and written whole. A write's JSON document is taken from
 * the parameter of the `::jsonb` cast the repository sends.
 */
function fakeDatabase(stored?: unknown) {
  // Settings are cached per process; each case starts from its own row.
  clearAllCaches();
  let row: { settings: unknown; updated_at: Date } | null =
    stored === undefined
      ? null
      : { settings: stored, updated_at: new Date("2026-10-01T00:00:00Z") };
  const writes: unknown[] = [];
  const audits: Record<string, unknown>[] = [];
  const database = {
    // The save and its audit entry run in one transaction; the stand-in has
    // one connection, so the transaction is the database itself.
    transaction: () => ({
      execute: async (work: (trx: unknown) => Promise<unknown>) =>
        await work(database),
    }),
    selectFrom: () => ({
      select: () => ({
        where: () => ({ executeTakeFirst: async () => row ?? undefined }),
      }),
    }),
    insertInto: (table: string) => ({
      values: (values: { settings: RawBuilder<unknown> }) => ({
        execute: async () => {
          assert.equal(table, "auth_audit_events");
          audits.push(values as unknown as Record<string, unknown>);
        },
        onConflict: () => ({
          returning: () => ({
            executeTakeFirstOrThrow: async () => {
              const node = values.settings.toOperationNode() as unknown as {
                parameters: { value: string }[];
              };
              const settings: unknown = JSON.parse(node.parameters[0]!.value);
              writes.push(settings);
              row = { settings, updated_at: new Date("2026-10-17T00:00:00Z") };
              return row;
            },
          }),
        }),
      }),
    }),
  } as unknown as Kysely<Database>;
  return { database, writes, audits };
}

await test("before anything is saved, the defaults apply and the phone rule follows the server's configuration", async () => {
  const { database } = fakeDatabase();
  const service = createPlatformSettingsService({ database });

  assert.deepEqual(await service.getSettings(), {
    settings: {
      appearance: {
        defaultDisplayMode: "dark",
        defaultColorTheme: "ocean",
        defaultVideoPlayerTheme: "youtube",
      },
      security: {
        requireVerifiedPhoneForEnrollment:
          config.REQUIRE_VERIFIED_PHONE_FOR_ENROLLMENT,
        maxDevicesPerStudent: 3,
        maxSimultaneousStreams: 1,
        googleSignInEnabled: true,
      },
      branding: DEFAULT_PLATFORM_BRANDING_SETTINGS,
      invoice: DEFAULT_PLATFORM_INVOICE_SETTINGS,
      legal: DEFAULT_PLATFORM_LEGAL_SETTINGS,
    },
    updatedAt: null,
  });
});

await test("a saved document fills in what it lacks, setting by setting", async () => {
  const { database } = fakeDatabase({
    appearance: { defaultDisplayMode: "light" },
    security: { studentTwoFactorEnabled: false, somethingRetired: 1 },
  });
  const service = createPlatformSettingsService({ database });

  const { settings } = await service.getSettings();
  assert.deepEqual(settings.appearance, {
    defaultDisplayMode: "light",
    defaultColorTheme: "ocean",
    defaultVideoPlayerTheme: "youtube",
  });
  // The retired student two-factor switch is not read back.
  assert.deepEqual(settings.security, {
    requireVerifiedPhoneForEnrollment:
      config.REQUIRE_VERIFIED_PHONE_FOR_ENROLLMENT,
    maxDevicesPerStudent: 3,
    maxSimultaneousStreams: 1,
    googleSignInEnabled: true,
  });
});

await test("Google sign-in is on until an admin turns it off", async () => {
  const { database } = fakeDatabase({ security: {} });
  const service = createPlatformSettingsService({ database });

  const { settings } = await service.getSettings();
  assert.equal(settings.security.googleSignInEnabled, true);
  assert.equal(await service.googleSignInEnabled(), true);
});

await test("a saved false turns Google sign-in off", async () => {
  const { database } = fakeDatabase({
    security: { googleSignInEnabled: false },
  });
  const service = createPlatformSettingsService({ database });

  const { settings } = await service.getSettings();
  assert.equal(settings.security.googleSignInEnabled, false);
  assert.equal(await service.googleSignInEnabled(), false);
});

await test("a stored Google sign-in value that is not a boolean reads as on", async () => {
  const { database } = fakeDatabase({
    security: { googleSignInEnabled: "no" },
  });
  const service = createPlatformSettingsService({ database });

  const { settings } = await service.getSettings();
  assert.equal(settings.security.googleSignInEnabled, true);
});

await test("an appearance the contract no longer accepts falls back to the default look, not a broken page", async () => {
  const { database } = fakeDatabase({
    appearance: { defaultDisplayMode: "sepia", defaultColorTheme: "ocean" },
  });
  const service = createPlatformSettingsService({ database });

  assert.deepEqual((await service.getPublicSettings()).appearance, {
    defaultDisplayMode: "dark",
    defaultColorTheme: "ocean",
    defaultVideoPlayerTheme: "youtube",
  });
});

await test("the default player theme is saved with the rest of the appearance and sent to every visitor", async () => {
  const { database, writes } = fakeDatabase({
    appearance: { defaultColorTheme: "grove" },
  });
  const service = createPlatformSettingsService({ database });

  await service.updateSettings(
    { appearance: { defaultVideoPlayerTheme: "cinema" } },
    null,
  );

  assert.deepEqual(writes, [
    {
      appearance: {
        defaultColorTheme: "grove",
        defaultVideoPlayerTheme: "cinema",
      },
    },
  ]);
  assert.equal(
    (await service.getPublicSettings()).appearance.defaultVideoPlayerTheme,
    "cinema",
  );
});

await test("a save writes only what was set, so the phone rule keeps following the configuration", async () => {
  const { database, writes } = fakeDatabase({
    appearance: { defaultColorTheme: "grove" },
  });
  const service = createPlatformSettingsService({ database });

  const saved = await service.updateSettings(
    { appearance: { defaultDisplayMode: "light" } },
    null,
  );

  assert.deepEqual(writes, [
    { appearance: { defaultColorTheme: "grove", defaultDisplayMode: "light" } },
  ]);
  assert.equal(saved.settings.appearance.defaultColorTheme, "grove");
  assert.equal(
    saved.settings.security.requireVerifiedPhoneForEnrollment,
    config.REQUIRE_VERIFIED_PHONE_FOR_ENROLLMENT,
  );
  assert.equal(saved.updatedAt, "2026-10-17T00:00:00.000Z");
  // Every instance on the same database sees the save at once.
  const other = createPlatformSettingsService({ database });
  assert.equal(
    (await other.getSettings()).settings.appearance.defaultDisplayMode,
    "light",
  );
});

await test("invoice details are saved field by field, and a field that no longer reads falls back alone", async () => {
  const { database, writes } = fakeDatabase({
    invoice: { companyName: "PROCODRR LABS LLP", gstin: "not a gstin" },
  });
  const service = createPlatformSettingsService({ database });

  const before = await service.getInvoiceSettings();
  assert.equal(before.companyName, "PROCODRR LABS LLP");
  assert.equal(before.gstin, "", "an unreadable GSTIN is left off");
  assert.equal(before.numberPrefix, "INV");

  const saved = await service.updateSettings(
    { invoice: { numberPrefix: "2e50", showLogo: false } },
    null,
  );
  assert.deepEqual(writes, [
    {
      invoice: {
        companyName: "PROCODRR LABS LLP",
        gstin: "not a gstin",
        numberPrefix: "2e50",
        showLogo: false,
      },
    },
  ]);
  assert.equal(saved.settings.invoice.numberPrefix, "2e50");
  assert.equal(saved.settings.invoice.showLogo, false);
});

await test("visitors are not sent the invoice details", async () => {
  const { database } = fakeDatabase({
    invoice: { address: "No 235, Indiranagar, Bengaluru" },
  });
  const service = createPlatformSettingsService({ database });

  const publicSettings = await service.getPublicSettings();
  assert.deepEqual(Object.keys(publicSettings).sort(), [
    "appearance",
    "branding",
    "security",
  ]);
});

await test("only a change to a security setting drops the cached sign-in answers", async () => {
  const { database } = fakeDatabase();
  let dropped = 0;
  const service = createPlatformSettingsService({
    database,
    onSecuritySettingsChange: () => {
      dropped += 1;
    },
  });

  await service.updateSettings(
    { appearance: { defaultDisplayMode: "light" } },
    null,
  );
  assert.equal(dropped, 0);
  await service.updateSettings(
    {
      security: {
        requireVerifiedPhoneForEnrollment:
          config.REQUIRE_VERIFIED_PHONE_FOR_ENROLLMENT,
      },
    },
    null,
  );
  assert.equal(dropped, 0, "saving the value already in force changes nothing");
  await service.updateSettings(
    {
      security: {
        requireVerifiedPhoneForEnrollment:
          !config.REQUIRE_VERIFIED_PHONE_FOR_ENROLLMENT,
      },
    },
    null,
  );
  assert.equal(dropped, 1);
});

/** The settings row, and one account opened at `createdAt` (if any). */
function fakeDatabaseWithAccount(
  requireVerifiedPhoneForEnrollment: boolean,
  createdAt: Date | null,
) {
  clearAllCaches();
  const settings = { security: { requireVerifiedPhoneForEnrollment } };
  return {
    selectFrom: (table: string) => ({
      select: () => ({
        where: () => ({
          executeTakeFirst: async () =>
            table === "users"
              ? createdAt
                ? { created_at: createdAt }
                : undefined
              : { settings, updated_at: new Date("2026-10-01T00:00:00Z") },
        }),
      }),
    }),
  } as unknown as Kysely<Database>;
}

await test("only accounts opened since the phone rule began are asked for a verified number", async () => {
  const before = new Date(PHONE_VERIFICATION_NEW_ACCOUNTS_FROM.getTime() - 1);
  const since = PHONE_VERIFICATION_NEW_ACCOUNTS_FROM;

  const existing = createPlatformSettingsService({
    database: fakeDatabaseWithAccount(true, before),
  });
  assert.equal(await existing.requiresVerifiedPhoneForEnrollment("u1"), false);

  const fresh = createPlatformSettingsService({
    database: fakeDatabaseWithAccount(true, since),
  });
  assert.equal(await fresh.requiresVerifiedPhoneForEnrollment("u1"), true);

  // The academy-wide answer, with no learner, is the setting itself.
  assert.equal(await existing.requiresVerifiedPhoneForEnrollment(), true);
});

await test("with the phone rule off, no account is asked", async () => {
  const service = createPlatformSettingsService({
    database: fakeDatabaseWithAccount(
      false,
      new Date(PHONE_VERIFICATION_NEW_ACCOUNTS_FROM.getTime() + 1),
    ),
  });
  assert.equal(await service.requiresVerifiedPhoneForEnrollment("u1"), false);
});

await test("a student device limit: 3 until set, null for no limit, and a stray value falls back to 3", async () => {
  const read = async (stored: unknown) =>
    (
      await createPlatformSettingsService({
        database: fakeDatabase(stored).database,
      }).getSettings()
    ).settings.security.maxDevicesPerStudent;
  assert.equal(await read(undefined), 3);
  assert.equal(await read({ security: { maxDevicesPerStudent: 5 } }), 5);
  assert.equal(await read({ security: { maxDevicesPerStudent: null } }), null);
  assert.equal(await read({ security: { maxDevicesPerStudent: 0 } }), 3);
  assert.equal(await read({ security: { maxDevicesPerStudent: "many" } }), 3);
});

await test("a stream limit: 1 until set, null for no limit, and a stray value falls back to 1", async () => {
  const read = async (stored: unknown) =>
    (
      await createPlatformSettingsService({
        database: fakeDatabase(stored).database,
      }).getSettings()
    ).settings.security.maxSimultaneousStreams;
  assert.equal(await read(undefined), 1);
  assert.equal(await read({ security: { maxSimultaneousStreams: 3 } }), 3);
  assert.equal(
    await read({ security: { maxSimultaneousStreams: null } }),
    null,
  );
  assert.equal(await read({ security: { maxSimultaneousStreams: 0 } }), 1);
  assert.equal(await read({ security: { maxSimultaneousStreams: "many" } }), 1);
});

await test("the website's artwork is saved piece by piece and sent to every visitor", async () => {
  const { database, writes } = fakeDatabase({
    branding: { iconUrl: "not an address" },
  });
  const service = createPlatformSettingsService({ database });

  // A stored value that does not read as an address is no icon at all.
  assert.deepEqual(
    (await service.getPublicSettings()).branding,
    DEFAULT_PLATFORM_BRANDING_SETTINGS,
  );

  const logo = "https://cdn.example.com/public/academy/logo/light.png";
  const icon = "https://cdn.example.com/public/academy/logo/icon.png";
  await service.setBrandAsset("logo-light", logo, null);
  const saved = await service.setBrandAsset("icon", icon, null);
  assert.deepEqual(saved.settings.branding, {
    logoLightUrl: logo,
    logoDarkUrl: null,
    iconUrl: icon,
  });
  assert.deepEqual((await service.getPublicSettings()).branding, {
    logoLightUrl: logo,
    logoDarkUrl: null,
    iconUrl: icon,
  });

  // Removing one leaves the others as they were.
  await service.setBrandAsset("logo-light", null, null);
  assert.deepEqual(writes.at(-1), {
    branding: { logoLightUrl: null, iconUrl: icon },
  });
});

await test("the affiliate program starts switched off with the PRD's starting numbers", async () => {
  const { database } = fakeDatabase();
  const service = createPlatformSettingsService({ database });

  assert.deepEqual(
    await service.getAffiliateProgramSettings(),
    DEFAULT_AFFILIATE_PROGRAM_SETTINGS,
  );
  assert.equal(DEFAULT_AFFILIATE_PROGRAM_SETTINGS.enabled, false);
  assert.equal(DEFAULT_AFFILIATE_PROGRAM_SETTINGS.attributionWindowDays, 30);
  assert.equal(DEFAULT_AFFILIATE_PROGRAM_SETTINGS.holdDays, 30);
  assert.equal(DEFAULT_AFFILIATE_PROGRAM_SETTINGS.minPayoutMinor, 50_000);
});

await test("affiliate settings that no longer read fall back one by one, and none of them reach the Platform page or the public", async () => {
  const { database } = fakeDatabase({
    affiliates: { enabled: true, holdDays: 400, joinMode: "invite_only" },
  });
  const service = createPlatformSettingsService({ database });

  const program = await service.getAffiliateProgramSettings();
  assert.equal(program.enabled, true);
  assert.equal(program.joinMode, "invite_only");
  assert.equal(program.holdDays, DEFAULT_AFFILIATE_PROGRAM_SETTINGS.holdDays);

  const { settings } = await service.getSettings();
  assert.equal("affiliates" in settings, false);
  assert.equal("affiliates" in (await service.getPublicSettings()), false);
});

await test("saving affiliate settings keeps the other sections and the affiliate settings not named", async () => {
  const { database, writes } = fakeDatabase({
    legal: { companyName: "Example Labs LLP" },
    affiliates: { joinMode: "invite_only" },
  });
  const service = createPlatformSettingsService({ database });

  const saved = await service.updateAffiliateProgramSettings(
    { enabled: true, buyerDiscountPercent: 10 },
    null,
  );

  assert.equal(saved.enabled, true);
  assert.equal(saved.buyerDiscountPercent, 10);
  assert.equal(saved.joinMode, "invite_only");
  assert.deepEqual(writes.at(-1), {
    legal: { companyName: "Example Labs LLP" },
    affiliates: {
      joinMode: "invite_only",
      enabled: true,
      buyerDiscountPercent: 10,
    },
  });
});

await test("turning Google sign-in off writes one audit entry naming who did it", async () => {
  const { database, audits } = fakeDatabase();
  const service = createPlatformSettingsService({ database });

  await service.updateSettings(
    { security: { googleSignInEnabled: false } },
    "user-1",
  );

  assert.equal(audits.length, 1);
  assert.equal(audits[0]!.event, "settings.google_sign_in.disabled");
  assert.equal(audits[0]!.actor_user_id, "user-1");
});

await test("turning Google sign-in back on writes an enabled entry", async () => {
  const { database, audits } = fakeDatabase({
    security: { googleSignInEnabled: false },
  });
  const service = createPlatformSettingsService({ database });

  await service.updateSettings(
    { security: { googleSignInEnabled: true } },
    "user-2",
  );

  assert.equal(audits.length, 1);
  assert.equal(audits[0]!.event, "settings.google_sign_in.enabled");
});

await test("saving the same Google value, or other settings, writes no audit entry", async () => {
  const { database, audits } = fakeDatabase();
  const service = createPlatformSettingsService({ database });

  await service.updateSettings(
    { security: { googleSignInEnabled: true } },
    "user-1",
  );
  await service.updateSettings(
    { security: { maxDevicesPerStudent: 5 } },
    "user-1",
  );
  await service.updateSettings(
    { appearance: { defaultDisplayMode: "light" } },
    "user-1",
  );

  assert.deepEqual(audits, []);
});
