import {
  DEFAULT_MAX_DEVICES_PER_STUDENT,
  DEFAULT_MAX_SIMULTANEOUS_STREAMS,
  DEFAULT_PLATFORM_APPEARANCE_SETTINGS,
  DEFAULT_PLATFORM_INVOICE_SETTINGS,
  DEFAULT_PLATFORM_LEARNING_SETTINGS,
  platformAppearanceSettingsSchema,
  platformInvoiceSettingsSchema,
  platformLearningSettingsSchema,
  platformSecuritySettingsSchema,
  type PlatformInvoiceSettings,
  type PlatformLearningSettings,
  type PlatformSettings,
  type PlatformSettingsResponse,
  type PublicPlatformSettings,
  type UpdatePlatformSettingsRequest,
} from "@veolms/contracts";
import { cacheTags, createCache, invalidateCache } from "@veolms/api-core";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import { config } from "../../config.ts";
import { getAcademyRow } from "../auth/index.ts";
import { httpError } from "../../lib/errors.ts";
import { systemClock, type Clock } from "../../lib/clock.ts";
import {
  findPlatformSettings,
  isMissingPlatformSettingsTable,
  lockPlatformSettings,
  savePlatformSettings,
} from "./platform-settings.repository.ts";

/**
 * The settings are read by public pages, sign-in, checkout and every
 * invoice, so they are kept in memory. A save replaces them in this process
 * and clears them in every other (`site`); this TTL only bounds a missed
 * message.
 */
const SETTINGS_CACHE_MS = 5 * 60_000;
const SETTINGS_KEY = "settings";

type StoredDocument = Record<string, Record<string, unknown>>;

interface StoredSettings {
  /** Only what an admin has set; anything missing follows its default. */
  document: StoredDocument;
  settings: PlatformSettings;
  updatedAt: Date | null;
}

// One copy for every service instance: the auth module builds its own
// instance for each route plugin, and all of them must see a save at once.
const cachedSettings = createCache<StoredSettings>({
  name: "platform.settings",
  ttlMs: SETTINGS_CACHE_MS,
  maxBytes: 1024 * 1024,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readDocument(value: unknown): StoredDocument {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]),
    ),
  );
}

/** Each invoice detail as saved, or its default when it does not read. */
function resolveInvoiceSettings(
  saved: Record<string, unknown>,
): PlatformInvoiceSettings {
  const fields = platformInvoiceSettingsSchema.shape;
  const read = <K extends keyof PlatformInvoiceSettings>(
    key: K,
  ): PlatformInvoiceSettings[K] => {
    const parsed = fields[key].safeParse(saved[key]);
    return parsed.success
      ? (parsed.data as PlatformInvoiceSettings[K])
      : DEFAULT_PLATFORM_INVOICE_SETTINGS[key];
  };
  const gstin = read("gstin");
  // Existing academies that already set a valid GSTIN before `gstEnabled`
  // existed keep GST active until an admin explicitly turns it off.
  const gstEnabled =
    typeof saved.gstEnabled === "boolean"
      ? read("gstEnabled")
      : gstin.length > 0;

  return {
    companyName: read("companyName"),
    address: read("address"),
    gstEnabled,
    gstRatePercent: read("gstRatePercent"),
    gstin,
    email: read("email"),
    phone: read("phone"),
    numberPrefix: read("numberPrefix"),
    signatoryLabel: read("signatoryLabel"),
    footerNote: read("footerNote"),
    showLogo: read("showLogo"),
    logoUrl: read("logoUrl"),
  };
}

/**
 * One threshold change, kept so a day can use the value that was in force at
 * its local midnight. The first entry is the baseline.
 */
export interface StreakThresholdChange {
  seq: number;
  percent: number;
  changedAt: Date;
}

/** The current threshold and the history a day start is resolved against. */
export interface StreakThresholdPolicy {
  currentPercent: number;
  history: StreakThresholdChange[];
}

/** Each learning setting as saved, or its default when it does not read. */
function resolveLearningSettings(
  saved: Record<string, unknown>,
): PlatformLearningSettings {
  const percent = saved.streakThresholdPercent;
  return {
    streakThresholdPercent:
      typeof percent === "number" &&
      Number.isInteger(percent) &&
      percent >= 1 &&
      percent <= 100
        ? percent
        : DEFAULT_PLATFORM_LEARNING_SETTINGS.streakThresholdPercent,
  };
}

/** The saved threshold history, oldest first; unreadable entries are skipped. */
function readThresholdHistory(
  saved: Record<string, unknown>,
): StreakThresholdChange[] {
  const raw = saved.streakThresholdHistory;
  if (!Array.isArray(raw)) return [];
  const changes: StreakThresholdChange[] = [];
  for (const [index, entry] of raw.entries()) {
    if (!isRecord(entry)) continue;
    const percent = entry.percent;
    if (
      typeof percent !== "number" ||
      !Number.isInteger(percent) ||
      percent < 1 ||
      percent > 100
    ) {
      continue;
    }
    const changedAt =
      typeof entry.changedAt === "string" ? new Date(entry.changedAt) : null;
    if (!changedAt || Number.isNaN(changedAt.getTime())) continue;
    const seq = typeof entry.seq === "number" ? entry.seq : index + 1;
    changes.push({ seq, percent, changedAt });
  }
  return changes.sort(
    (left, right) =>
      left.changedAt.getTime() - right.changedAt.getTime() ||
      left.seq - right.seq,
  );
}

function toStoredHistory(changes: readonly StreakThresholdChange[]) {
  return changes.map((change) => ({
    seq: change.seq,
    percent: change.percent,
    changedAt: change.changedAt.toISOString(),
  }));
}

/** The threshold policy a day's start is judged against. */
function resolveThresholdPolicy(
  document: StoredDocument,
): StreakThresholdPolicy {
  const learning = resolveLearningSettings(document.learning ?? {});
  const history = readThresholdHistory(document.learning ?? {});
  if (history.length === 0) {
    history.push({
      seq: 1,
      percent: learning.streakThresholdPercent,
      changedAt: new Date(0),
    });
  }
  return { currentPercent: learning.streakThresholdPercent, history };
}

/**
 * The settings in force: each one saved by an admin, or its default. A
 * document written by another version of the contract keeps what still
 * reads correctly, setting by setting, rather than failing the page.
 */
function resolveSettings(document: StoredDocument): PlatformSettings {
  const appearance = platformAppearanceSettingsSchema.safeParse(
    document.appearance ?? {},
  );
  const security = document.security ?? {};
  return {
    appearance: appearance.success
      ? appearance.data
      : DEFAULT_PLATFORM_APPEARANCE_SETTINGS,
    security: {
      // Until an admin decides, the server's configuration does.
      requireVerifiedPhoneForEnrollment:
        typeof security.requireVerifiedPhoneForEnrollment === "boolean"
          ? security.requireVerifiedPhoneForEnrollment
          : config.REQUIRE_VERIFIED_PHONE_FOR_ENROLLMENT,
      // Null is "no limit", saved by an admin; anything else that does not
      // read as a limit is the default.
      maxDevicesPerStudent:
        security.maxDevicesPerStudent === null
          ? null
          : (platformSecuritySettingsSchema.shape.maxDevicesPerStudent.safeParse(
              security.maxDevicesPerStudent,
            ).data ?? DEFAULT_MAX_DEVICES_PER_STUDENT),
      maxSimultaneousStreams:
        security.maxSimultaneousStreams === null
          ? null
          : (platformSecuritySettingsSchema.shape.maxSimultaneousStreams.safeParse(
              security.maxSimultaneousStreams,
            ).data ?? DEFAULT_MAX_SIMULTANEOUS_STREAMS),
    },
    invoice: resolveInvoiceSettings(document.invoice ?? {}),
    learning: resolveLearningSettings(document.learning ?? {}),
  };
}

/** What every visitor is sent: everything but the invoice details. */
function toPublicSettings(settings: PlatformSettings): PublicPlatformSettings {
  return {
    appearance: settings.appearance,
    security: settings.security,
    learning: settings.learning,
    phoneCodes: !config.WHATSAPP_OTP_ENABLED
      ? "sms"
      : config.WHATSAPP_OTP_FOR_ALL_COUNTRIES
        ? "whatsapp"
        : "mixed",
  };
}

function toResponse(stored: StoredSettings): PlatformSettingsResponse {
  return {
    settings: stored.settings,
    updatedAt: stored.updatedAt?.toISOString() ?? null,
  };
}

export interface PlatformSettingsService {
  getSettings(): Promise<PlatformSettingsResponse>;
  /** The settings every visitor follows: nothing in them is private. */
  getPublicSettings(): Promise<PublicPlatformSettings>;
  /** What the academy prints on its invoices. */
  getInvoiceSettings(): Promise<PlatformInvoiceSettings>;
  updateSettings(
    changes: UpdatePlatformSettingsRequest,
    updatedBy: string | null,
  ): Promise<PlatformSettingsResponse>;
  /**
   * Sets the invoice-only logo, or clears it (null) so invoices print the
   * General tab's logo. The address must be one the upload checked.
   */
  setInvoiceLogo(
    logoUrl: string | null,
    updatedBy: string | null,
  ): Promise<PlatformSettingsResponse>;
  /**
   * Whether enrolling needs a verified mobile number: the academy's
   * setting. It applies to every account without a verified number, however
   * long ago the account was opened.
   */
  requiresVerifiedPhoneForEnrollment(): Promise<boolean>;
  /** How many devices a student may be signed in on at once; null for any. */
  maxDevicesPerStudent(): Promise<number | null>;
  /** How many devices a student may play video on at once; null for no limit. */
  maxSimultaneousStreams(): Promise<number | null>;
  /**
   * The current streak threshold and its history, for selecting the value a
   * learner's day began with.
   */
  getStreakThresholdPolicy(): Promise<StreakThresholdPolicy>;
}

export function createPlatformSettingsService({
  database,
  onSecuritySettingsChange,
  clock = systemClock,
}: {
  database: Kysely<Database>;
  /**
   * Called after a save that changed a security setting, so that signed-in
   * requests stop using answers worked out under the old rules.
   */
  onSecuritySettingsChange?: () => void;
  clock?: Clock;
}): PlatformSettingsService {
  async function loadSettings(): Promise<StoredSettings> {
    let row: Awaited<ReturnType<typeof findPlatformSettings>>;
    try {
      row = await findPlatformSettings(database);
    } catch (error) {
      // Until the settings migration has run there is nothing to read, and
      // every page and sign-in must keep working on the defaults.
      if (!isMissingPlatformSettingsTable(error)) throw error;
      row = null;
    }
    const document = readDocument(row?.settings);
    return {
      document,
      settings: resolveSettings(document),
      updatedAt: row?.updatedAt ?? null,
    };
  }

  function readSettings(): Promise<StoredSettings> {
    // A failed read is not kept: the next request tries again.
    return cachedSettings.fetch(SETTINGS_KEY, loadSettings, {
      tags: [cacheTags.site],
    });
  }

  async function updateSettings(
    changes: UpdatePlatformSettingsRequest & {
      invoice?: Partial<PlatformInvoiceSettings>;
    },
    updatedBy: string | null,
  ): Promise<PlatformSettingsResponse> {
    let result: { current: StoredSettings; saved: StoredSettings };
    try {
      result = await database.transaction().execute(async (trx) => {
        // Hold the row until the write commits: two admins (or two
        // processes) changing different settings otherwise read the same
        // document, and the second save drops the first.
        const row = await lockPlatformSettings(trx);
        const storedDocument = readDocument(row?.settings);
        const stored: StoredSettings = {
          document: storedDocument,
          settings: resolveSettings(storedDocument),
          updatedAt: row?.updatedAt ?? null,
        };
        // Only the settings named in the request are written; the others keep
        // following their defaults (the phone rule follows the server's
        // configuration until an admin sets it here).
        const document: StoredDocument = {
          ...stored.document,
          ...(changes.appearance
            ? {
                appearance: {
                  ...stored.document.appearance,
                  ...changes.appearance,
                },
              }
            : {}),
          ...(changes.security
            ? {
                security: {
                  ...stored.document.security,
                  ...changes.security,
                },
              }
            : {}),
          ...(changes.invoice
            ? { invoice: { ...stored.document.invoice, ...changes.invoice } }
            : {}),
          ...(changes.learning
            ? { learning: { ...stored.document.learning, ...changes.learning } }
            : {}),
        };

        if (changes.learning) {
          // The current value and its history are saved together in one
          // upsert, so a day start can always resolve against them
          // atomically.
          const previousPercent =
            stored.settings.learning.streakThresholdPercent;
          const nextLearning = resolveLearningSettings(document.learning ?? {});
          const history = readThresholdHistory(document.learning ?? {});
          const baseline =
            history.length > 0
              ? history
              : [
                  {
                    seq: 1,
                    percent: previousPercent,
                    changedAt: new Date(0),
                  },
                ];
          if (nextLearning.streakThresholdPercent !== previousPercent) {
            baseline.push({
              seq: (baseline.at(-1)?.seq ?? 0) + 1,
              percent: nextLearning.streakThresholdPercent,
              changedAt: clock.now(),
            });
          }
          document.learning = {
            ...document.learning,
            ...nextLearning,
            streakThresholdHistory: toStoredHistory(baseline),
          };
        }

        const written = await savePlatformSettings(trx, {
          settings: document,
          updatedBy,
        });
        const writtenDocument = readDocument(written.settings);
        return {
          current: stored,
          saved: {
            document: writtenDocument,
            settings: resolveSettings(writtenDocument),
            updatedAt: written.updatedAt,
          },
        };
      });
    } catch (error) {
      if (!isMissingPlatformSettingsTable(error)) throw error;
      throw httpError(
        503,
        "PLATFORM_SETTINGS_UNAVAILABLE",
        "Platform settings cannot be saved until the database is updated.",
      );
    }

    const { current, saved } = result;
    // Every other process reads the saved settings again; this one keeps
    // what it just wrote.
    invalidateCache([cacheTags.site]);
    cachedSettings.set(SETTINGS_KEY, saved, { tags: [cacheTags.site] });
    if (
      JSON.stringify(saved.settings.security) !==
      JSON.stringify(current.settings.security)
    ) {
      onSecuritySettingsChange?.();
    }
    return toResponse(saved);
  }

  /**
   * The academy as its pages present it. Null when it cannot be read, so the
   * page keeps what it was built with and the settings still arrive.
   */
  async function readAcademy(invoice: PlatformInvoiceSettings) {
    try {
      const academy = await getAcademyRow(database);
      return {
        academy: {
          name: academy?.name.trim() || config.ACADEMY_NAME,
          logoUrl: academy?.logo_url ?? null,
          supportEmail: invoice.email.trim() || null,
          companyName: invoice.companyName.trim() || null,
          legacyBrand: academy?.legacy_brand === true,
        },
      };
    } catch {
      return { academy: null };
    }
  }

  return {
    getSettings: async () => toResponse(await readSettings()),
    getPublicSettings: async () => {
      const { settings } = await readSettings();
      return {
        ...toPublicSettings(settings),
        ...(await readAcademy(settings.invoice)),
      };
    },
    getInvoiceSettings: async () => (await readSettings()).settings.invoice,
    updateSettings,
    setInvoiceLogo: async (logoUrl, updatedBy) =>
      await updateSettings({ invoice: { logoUrl } }, updatedBy),
    maxDevicesPerStudent: async () =>
      (await readSettings()).settings.security.maxDevicesPerStudent,
    maxSimultaneousStreams: async () =>
      (await readSettings()).settings.security.maxSimultaneousStreams,
    requiresVerifiedPhoneForEnrollment: async () =>
      (await readSettings()).settings.security
        .requireVerifiedPhoneForEnrollment,
    getStreakThresholdPolicy: async () =>
      resolveThresholdPolicy((await readSettings()).document),
  };
}
