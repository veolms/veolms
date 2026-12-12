import {
  SETTINGS_DOCUMENT_MAX_BYTES,
  SETTINGS_DOCUMENT_MAX_DEPTH,
  SETTINGS_SCHEMA_VERSION,
  THEME_SCHEMA_VERSION,
  settingsDocumentSchema,
  type SettingsDocument,
  type SettingsRecord,
  type SettingsResponse,
  type ValidationIssue,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import type { ZodError } from "zod";

import { AppError } from "../../lib/errors.ts";
import { toSettingsRecord } from "./settings.mapper.ts";
import * as repository from "./settings.repository.ts";

/** A database unique_violation (SQLSTATE 23505). */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

/** A database check_violation (SQLSTATE 23514). */
function isCheckViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23514"
  );
}

function invalidStoredDocument(): AppError {
  return new AppError(
    400,
    "SETTINGS_DOCUMENT_INVALID",
    "The settings document does not meet the storage rules.",
  );
}

function settingsNotFound(): AppError {
  return new AppError(
    404,
    "SETTINGS_NOT_FOUND",
    "settings.json has not been saved for this account.",
  );
}

function settingsAlreadyExist(): AppError {
  return new AppError(
    409,
    "SETTINGS_ALREADY_EXISTS",
    "settings.json already exists for this account. Reload and save again.",
  );
}

function revisionConflict(): AppError {
  return new AppError(
    409,
    "SETTINGS_REVISION_CONFLICT",
    "settings.json changed since you loaded it. Reload and save again.",
  );
}

/** JSON Pointer, matching the `path` shape the API uses elsewhere. */
function pointer(parts: readonly PropertyKey[]): string {
  if (parts.length === 0) return "/";
  return `/${parts
    .map((part) => String(part).replaceAll("~", "~0").replaceAll("/", "~1"))
    .join("/")}`;
}

function issuesOf(error: ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: pointer(issue.path),
    message: issue.message,
  }));
}

/**
 * The deepest container allowed. Computed iteratively so a hostile,
 * deeply-nested body cannot overflow the stack before Zod sees it.
 */
function exceedsDepth(value: unknown, maxDepth: number): boolean {
  const stack: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  while (stack.length > 0) {
    const entry = stack.pop()!;
    if (entry.value === null || typeof entry.value !== "object") continue;
    if (entry.depth >= maxDepth) return true;
    for (const child of Object.values(entry.value)) {
      stack.push({ value: child, depth: entry.depth + 1 });
    }
  }
  return false;
}

function nestedThemeVersion(input: Record<string, unknown>): unknown {
  const methods = input.methods;
  if (methods === null || typeof methods !== "object") return undefined;
  const theme = (methods as Record<string, unknown>).theme;
  if (theme === null || typeof theme !== "object") return undefined;
  return (theme as Record<string, unknown>).schemaVersion;
}

/**
 * Validates an opaque settings.json body in a fixed order: type, size,
 * envelope version, nested theme version, nesting, then the strict schema.
 * Size and nesting are cheap and bounded before the recursive schema runs.
 */
export function parseSettingsDocument(input: unknown): SettingsDocument {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new AppError(
      400,
      "SETTINGS_DOCUMENT_INVALID",
      "settings.json must be a JSON object.",
    );
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(input);
  } catch {
    throw new AppError(
      400,
      "SETTINGS_DOCUMENT_INVALID",
      "settings.json must be plain JSON.",
    );
  }

  if (Buffer.byteLength(serialized, "utf8") > SETTINGS_DOCUMENT_MAX_BYTES) {
    throw new AppError(
      413,
      "SETTINGS_DOCUMENT_TOO_LARGE",
      `settings.json is at most ${SETTINGS_DOCUMENT_MAX_BYTES} bytes.`,
    );
  }

  const record = input as Record<string, unknown>;
  if (
    record.settingsVersion !== undefined &&
    record.settingsVersion !== SETTINGS_SCHEMA_VERSION
  ) {
    throw new AppError(
      400,
      "SETTINGS_SCHEMA_VERSION_UNSUPPORTED",
      `Only settings schema version ${SETTINGS_SCHEMA_VERSION} is supported.`,
    );
  }

  const themeVersion = nestedThemeVersion(record);
  if (themeVersion !== undefined && themeVersion !== THEME_SCHEMA_VERSION) {
    throw new AppError(
      400,
      "THEME_SCHEMA_VERSION_UNSUPPORTED",
      `Only theme schema version ${THEME_SCHEMA_VERSION} is supported.`,
    );
  }

  if (exceedsDepth(input, SETTINGS_DOCUMENT_MAX_DEPTH)) {
    throw new AppError(
      400,
      "SETTINGS_DOCUMENT_TOO_DEEP",
      `settings.json nests at most ${SETTINGS_DOCUMENT_MAX_DEPTH} levels deep.`,
    );
  }

  const parsed = settingsDocumentSchema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(
      400,
      "SETTINGS_DOCUMENT_INVALID",
      "settings.json is not valid.",
      issuesOf(parsed.error),
    );
  }
  return parsed.data;
}

export interface SettingsServiceOptions {
  database: Kysely<Database>;
}

/**
 * A learner's settings.json. Every operation takes the owner's id from the
 * session, and the repository's queries include it, so one learner's file
 * can never be read or changed by another.
 */
export function createSettingsService({ database }: SettingsServiceOptions) {
  async function get(ownerId: string): Promise<SettingsResponse> {
    const row = await repository.findSettings(database, ownerId);
    return { settings: row ? toSettingsRecord(row) : null };
  }

  async function create(
    ownerId: string,
    input: unknown,
  ): Promise<SettingsRecord> {
    const settings = parseSettingsDocument(input);
    try {
      const row = await repository.insertSettings(database, {
        ownerId,
        settings,
        settingsVersion: settings.settingsVersion,
      });
      return toSettingsRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw settingsAlreadyExist();
      if (isCheckViolation(error)) throw invalidStoredDocument();
      throw error;
    }
  }

  async function update(
    ownerId: string,
    expectedRevision: number,
    input: unknown,
  ): Promise<SettingsRecord> {
    const settings = parseSettingsDocument(input);

    // A clear 404 before anything about revisions is disclosed.
    const existing = await repository.findSettings(database, ownerId);
    if (!existing) throw settingsNotFound();
    if (existing.revision !== expectedRevision) throw revisionConflict();

    let row: repository.UserSettingsRow | null;
    try {
      row = await repository.updateSettings(database, {
        ownerId,
        expectedRevision,
        settings,
        settingsVersion: settings.settingsVersion,
      });
    } catch (error) {
      if (isCheckViolation(error)) throw invalidStoredDocument();
      throw error;
    }

    if (!row) {
      // The row moved or disappeared between the read and the guarded write.
      const stillThere = await repository.findSettings(database, ownerId);
      if (!stillThere) throw settingsNotFound();
      throw revisionConflict();
    }
    return toSettingsRecord(row);
  }

  return { get, create, update };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
