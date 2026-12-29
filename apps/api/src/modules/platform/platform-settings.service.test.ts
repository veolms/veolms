import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { DEFAULT_PLATFORM_INVOICE_SETTINGS } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely, RawBuilder } from "kysely";

import { config } from "../../config.ts";
import { createPlatformSettingsService } from "./platform-settings.service.ts";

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
  const database = {
    selectFrom: () => ({
      select: () => ({
        where: () => {
          const builder = {
            forUpdate: () => builder,
            executeTakeFirst: async () => row ?? undefined,
          };
          return builder;
        },
      }),
    }),
    transaction: () => ({
      execute: async (work: (trx: unknown) => Promise<unknown>) =>
        await work(database),
    }),
    insertInto: () => ({
      values: (values: { settings: RawBuilder<unknown> }) => ({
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
  return { database, writes };
}

await test("before anything is saved, the defaults apply and the phone rule follows the server's configuration", async () => {
  const { database } = fakeDatabase();
  const service = createPlatformSettingsService({ database });

  assert.deepEqual(await service.getSettings(), {
    settings: {
      appearance: {
        defaultDisplayMode: "dark",
        defaultColorTheme: "ocean",
        defaultVideoPlayerTheme: "veo-player",
      },
      security: {
        requireVerifiedPhoneForEnrollment:
          config.REQUIRE_VERIFIED_PHONE_FOR_ENROLLMENT,
        maxDevicesPerStudent: 3,
        maxSimultaneousStreams: 1,
      },
      invoice: DEFAULT_PLATFORM_INVOICE_SETTINGS,
      learning: { streakThresholdPercent: 80 },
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
    defaultVideoPlayerTheme: "veo-player",
  });
  // The retired student two-factor switch is not read back.
  assert.deepEqual(settings.security, {
    requireVerifiedPhoneForEnrollment:
      config.REQUIRE_VERIFIED_PHONE_FOR_ENROLLMENT,
    maxDevicesPerStudent: 3,
    maxSimultaneousStreams: 1,
  });
});

await test("an appearance the contract no longer accepts falls back to the default look, not a broken page", async () => {
  const { database } = fakeDatabase({
    appearance: { defaultDisplayMode: "sepia", defaultColorTheme: "ocean" },
  });
  const service = createPlatformSettingsService({ database });

  assert.deepEqual((await service.getPublicSettings()).appearance, {
    defaultDisplayMode: "dark",
    defaultColorTheme: "ocean",
    defaultVideoPlayerTheme: "veo-player",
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
    invoice: {
      companyName: "PROCODRR LABS LLP",
      gstin: "not a gstin",
    },
  });
  const service = createPlatformSettingsService({ database });

  const before = await service.getInvoiceSettings();
  assert.equal(before.companyName, "PROCODRR LABS LLP");
  assert.equal(before.gstin, "", "an unreadable GSTIN is left off");
  assert.equal(before.gstEnabled, false);
  assert.equal(before.gstRatePercent, 18);
  assert.equal(before.numberPrefix, "INV");

  const saved = await service.updateSettings(
    {
      invoice: {
        numberPrefix: "2e50",
        showLogo: false,
        gstEnabled: true,
        gstRatePercent: 12,
      },
    },
    null,
  );
  assert.deepEqual(writes, [
    {
      invoice: {
        companyName: "PROCODRR LABS LLP",
        gstin: "not a gstin",
        numberPrefix: "2e50",
        showLogo: false,
        gstEnabled: true,
        gstRatePercent: 12,
      },
    },
  ]);
  assert.equal(saved.settings.invoice.numberPrefix, "2e50");
  assert.equal(saved.settings.invoice.showLogo, false);
  assert.equal(saved.settings.invoice.gstEnabled, true);
  assert.equal(saved.settings.invoice.gstRatePercent, 12);

  // Older settings with a valid GSTIN infer GST enabled unless toggled off.
  const legacyWithGstin = createPlatformSettingsService({
    database: fakeDatabase({ invoice: { gstin: "29ABCDE1234F1Z5" } }).database,
  });
  assert.equal((await legacyWithGstin.getInvoiceSettings()).gstEnabled, true);
});

await test("visitors are not sent the invoice details", async () => {
  const { database } = fakeDatabase({
    invoice: { address: "No 235, Indiranagar, Bengaluru" },
  });
  const service = createPlatformSettingsService({ database });

  const publicSettings = await service.getPublicSettings();
  // phoneCodes (how codes are sent) is public by design; invoice is not.
  // Null: this fake has no academy row to read.
  assert.equal(publicSettings.academy, null);
  assert.deepEqual(Object.keys(publicSettings).sort(), [
    "academy",
    "appearance",
    "learning",
    "phoneCodes",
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

/** The settings row, with the academy's phone rule on or off. */
function fakeDatabaseWithPhoneRule(requireVerifiedPhoneForEnrollment: boolean) {
  clearAllCaches();
  const settings = { security: { requireVerifiedPhoneForEnrollment } };
  return {
    selectFrom: () => ({
      select: () => ({
        where: () => ({
          executeTakeFirst: async () => ({
            settings,
            updated_at: new Date("2026-10-01T00:00:00Z"),
          }),
        }),
      }),
    }),
  } as unknown as Kysely<Database>;
}

await test("with the phone rule on, every account is asked for a verified number, old or new", async () => {
  const service = createPlatformSettingsService({
    database: fakeDatabaseWithPhoneRule(true),
  });
  assert.equal(await service.requiresVerifiedPhoneForEnrollment(), true);
});

await test("with the phone rule off, no account is asked", async () => {
  const service = createPlatformSettingsService({
    database: fakeDatabaseWithPhoneRule(false),
  });
  assert.equal(await service.requiresVerifiedPhoneForEnrollment(), false);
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

await test("an unreadable streak threshold falls back to 80, alone", async () => {
  const read = async (stored: unknown) =>
    (
      await createPlatformSettingsService({
        database: fakeDatabase(stored).database,
      }).getSettings()
    ).settings.learning.streakThresholdPercent;
  assert.equal(await read(undefined), 80);
  assert.equal(await read({ learning: { streakThresholdPercent: 55 } }), 55);
  assert.equal(await read({ learning: { streakThresholdPercent: 0 } }), 80);
  assert.equal(await read({ learning: { streakThresholdPercent: 101 } }), 80);
  assert.equal(
    await read({ learning: { streakThresholdPercent: "high" } }),
    80,
  );
});

await test("a threshold change is recorded with the moment it was saved", async () => {
  const { database, writes } = fakeDatabase();
  let instant = new Date("2026-12-02T10:00:00Z");
  const service = createPlatformSettingsService({
    database,
    clock: { now: () => instant },
  });

  const before = await service.getStreakThresholdPolicy();
  assert.equal(before.currentPercent, 80);
  assert.deepEqual(
    before.history.map((change) => [change.seq, change.percent]),
    [[1, 80]],
  );

  instant = new Date("2026-12-03T06:30:00Z");
  await service.updateSettings(
    { learning: { streakThresholdPercent: 90 } },
    null,
  );

  const after = await service.getStreakThresholdPolicy();
  assert.equal(after.currentPercent, 90);
  assert.deepEqual(
    after.history.map((change) => [change.seq, change.percent]),
    [
      [1, 80],
      [2, 90],
    ],
  );
  assert.equal(
    after.history[1]!.changedAt.toISOString(),
    "2026-12-03T06:30:00.000Z",
  );

  // The history lives in the same document, so a day start can always
  // resolve against the current value and its changes atomically.
  const saved = writes.at(-1) as {
    learning: {
      streakThresholdPercent: number;
      streakThresholdHistory: Array<{ seq: number; percent: number }>;
    };
  };
  assert.equal(saved.learning.streakThresholdPercent, 90);
  assert.deepEqual(
    saved.learning.streakThresholdHistory.map((change) => [
      change.seq,
      change.percent,
    ]),
    [
      [1, 80],
      [2, 90],
    ],
  );
});

await test("saving the same threshold again does not add a change", async () => {
  const { database, writes } = fakeDatabase();
  const service = createPlatformSettingsService({
    database,
    clock: { now: () => new Date("2026-12-03T06:30:00Z") },
  });

  await service.updateSettings(
    { learning: { streakThresholdPercent: 80 } },
    null,
  );
  assert.equal(writes.length, 1);
  const saved = writes.at(-1) as {
    learning: { streakThresholdHistory: Array<{ percent: number }> };
  };
  assert.deepEqual(
    saved.learning.streakThresholdHistory.map((change) => change.percent),
    [80],
  );
});
