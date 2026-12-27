import assert from "node:assert/strict";
import { test } from "node:test";

import {
  notificationQuietHoursOverrideSchema,
  notificationQuietHoursStateSchema,
  notificationQuietHoursTimeSchema,
  upsertNotificationQuietHoursSchema,
} from "@veolms/contracts";

await test("quiet-hours times accept HH:mm only", () => {
  assert.equal(notificationQuietHoursTimeSchema.parse("22:30"), "22:30");
  assert.equal(notificationQuietHoursTimeSchema.parse("07:05"), "07:05");
  assert.throws(() => notificationQuietHoursTimeSchema.parse("22:30:45"));
  assert.throws(() => notificationQuietHoursTimeSchema.parse("7:05"));
  assert.throws(() => notificationQuietHoursTimeSchema.parse("25:00"));
});

await test("upsert schedule validates timezone, times and optional enabled", () => {
  const valid = upsertNotificationQuietHoursSchema.parse({
    timezone: "Asia/Kolkata",
    startTime: "23:00",
    endTime: "06:30",
  });
  assert.equal(valid.enabled, undefined, "enabled is optional");
  const withEnabled = upsertNotificationQuietHoursSchema.parse({
    timezone: "Asia/Kolkata",
    startTime: "22:00",
    endTime: "06:30",
    enabled: false,
  });
  assert.equal(withEnabled.enabled, false);
  assert.throws(() =>
    upsertNotificationQuietHoursSchema.parse({
      timezone: "",
      startTime: "22:00",
      endTime: "06:30",
    }),
  );
  assert.throws(() =>
    upsertNotificationQuietHoursSchema.parse({
      timezone: "Asia/Kolkata",
      startTime: "22:00",
      endTime: "26:30",
    }),
  );
});

await test("override schema discriminates today from duration presets", () => {
  const today = notificationQuietHoursOverrideSchema.parse({ kind: "today" });
  assert.equal(today.kind, "today");
  for (const durationMinutes of [30, 60, 120, 240]) {
    const duration = notificationQuietHoursOverrideSchema.parse({
      kind: "duration",
      durationMinutes,
    });
    assert.equal(duration.kind, "duration");
    assert.equal(duration.durationMinutes, durationMinutes);
  }
  assert.throws(() =>
    notificationQuietHoursOverrideSchema.parse({ kind: "duration" }),
  );
  assert.throws(() =>
    notificationQuietHoursOverrideSchema.parse({
      kind: "duration",
      durationMinutes: 45,
    }),
  );
  assert.throws(() =>
    notificationQuietHoursOverrideSchema.parse({ kind: "other" }),
  );
});

await test("quiet-hours state requires the reported fields", () => {
  const state = notificationQuietHoursStateSchema.parse({
    schedule: {
      enabled: true,
      timezone: "Asia/Kolkata",
      startTime: "22:00",
      endTime: "06:30",
    },
    active: true,
    windowEndsAt: "2026-12-18T01:00:00.000Z",
    override: null,
  });
  assert.equal(state.active, true);
  assert.equal(state.override, null);
  assert.throws(() =>
    notificationQuietHoursStateSchema.parse({
      schedule: null,
      active: false,
      windowEndsAt: null,
    }),
  );
  const withOverride = notificationQuietHoursStateSchema.parse({
    schedule: null,
    active: false,
    windowEndsAt: null,
    override: {
      kind: "duration",
      startsAt: "2026-12-18T12:00:00.000Z",
      expiresAt: "2026-12-18T13:00:00.000Z",
      localDate: null,
    },
  });
  assert.equal(withOverride.override?.kind, "duration");
  assert.equal(withOverride.override?.localDate, null);
});
