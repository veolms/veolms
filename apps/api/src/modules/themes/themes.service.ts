import {
  THEME_DOCUMENT_MAX_BYTES,
  THEME_DOCUMENT_MAX_DEPTH,
  THEME_SCHEMA_VERSION,
  themeDocumentSchema,
  type DeleteThemeResponse,
  type ThemeDocument,
  type ThemeListResponse,
  type ThemeRecord,
  type ValidationIssue,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import type { ZodError } from "zod";

import { AppError } from "../../lib/errors.ts";
import { toThemeRecord, toThemeSummary } from "./themes.mapper.ts";
import * as repository from "./themes.repository.ts";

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
    "THEME_DOCUMENT_INVALID",
    "The theme document does not meet the storage rules.",
  );
}

function themeNotFound(): AppError {
  return new AppError(404, "THEME_NOT_FOUND", "Theme not found.");
}

function themeNameTaken(): AppError {
  return new AppError(
    409,
    "THEME_NAME_TAKEN",
    "You already have a theme with this name.",
  );
}

function revisionConflict(): AppError {
  return new AppError(
    409,
    "THEME_REVISION_CONFLICT",
    "This theme changed since you loaded it. Reload and save again.",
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

/**
 * Validates an opaque request document in a fixed order: type, size, version,
 * nesting, then the strict schema. The order matters — size and nesting are
 * cheap and bounded before the recursive schema runs.
 */
export function parseThemeDocument(input: unknown): ThemeDocument {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new AppError(
      400,
      "THEME_DOCUMENT_INVALID",
      "A theme document must be a JSON object.",
    );
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(input);
  } catch {
    throw new AppError(
      400,
      "THEME_DOCUMENT_INVALID",
      "A theme document must be plain JSON.",
    );
  }

  if (Buffer.byteLength(serialized, "utf8") > THEME_DOCUMENT_MAX_BYTES) {
    throw new AppError(
      413,
      "THEME_DOCUMENT_TOO_LARGE",
      `A theme document is at most ${THEME_DOCUMENT_MAX_BYTES} bytes.`,
    );
  }

  const version = (input as Record<string, unknown>).schemaVersion;
  if (version !== undefined && version !== THEME_SCHEMA_VERSION) {
    throw new AppError(
      400,
      "THEME_SCHEMA_VERSION_UNSUPPORTED",
      `Only theme schema version ${THEME_SCHEMA_VERSION} is supported.`,
    );
  }

  if (exceedsDepth(input, THEME_DOCUMENT_MAX_DEPTH)) {
    throw new AppError(
      400,
      "THEME_DOCUMENT_TOO_DEEP",
      `A theme document nests at most ${THEME_DOCUMENT_MAX_DEPTH} levels deep.`,
    );
  }

  const parsed = themeDocumentSchema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(
      400,
      "THEME_DOCUMENT_INVALID",
      "The theme document is not valid.",
      issuesOf(parsed.error),
    );
  }
  return parsed.data;
}

export interface ThemesServiceOptions {
  database: Kysely<Database>;
}

/**
 * A learner's private themes. Every operation takes the owner's id from the
 * session, and the repository's queries include it, so one learner's theme
 * can never be read, changed or deleted by another.
 */
export function createThemesService({ database }: ThemesServiceOptions) {
  async function list(ownerId: string): Promise<ThemeListResponse> {
    const rows = await repository.listThemes(database, ownerId);
    return { themes: rows.map(toThemeSummary) };
  }

  async function get(ownerId: string, themeId: string): Promise<ThemeRecord> {
    const row = await repository.findTheme(database, ownerId, themeId);
    if (!row) throw themeNotFound();
    return toThemeRecord(row);
  }

  async function create(ownerId: string, input: unknown): Promise<ThemeRecord> {
    const document = parseThemeDocument(input);
    try {
      const row = await repository.insertTheme(database, {
        ownerId,
        name: document.name,
        document,
        schemaVersion: document.schemaVersion,
      });
      return toThemeRecord(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw themeNameTaken();
      if (isCheckViolation(error)) throw invalidStoredDocument();
      throw error;
    }
  }

  async function update(
    ownerId: string,
    themeId: string,
    expectedRevision: number,
    input: unknown,
  ): Promise<ThemeRecord> {
    const document = parseThemeDocument(input);

    // A clear 404 for someone else's (or a missing) theme before anything
    // about revisions is disclosed.
    const existing = await repository.findTheme(database, ownerId, themeId);
    if (!existing) throw themeNotFound();
    if (existing.revision !== expectedRevision) throw revisionConflict();

    let row: repository.UserThemeRow | null;
    try {
      row = await repository.updateTheme(database, {
        ownerId,
        themeId,
        expectedRevision,
        name: document.name,
        document,
        schemaVersion: document.schemaVersion,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw themeNameTaken();
      if (isCheckViolation(error)) throw invalidStoredDocument();
      throw error;
    }

    if (!row) {
      // The row moved or disappeared between the read and the guarded write.
      const stillThere = await repository.findTheme(database, ownerId, themeId);
      if (!stillThere) throw themeNotFound();
      throw revisionConflict();
    }
    return toThemeRecord(row);
  }

  async function remove(
    ownerId: string,
    themeId: string,
  ): Promise<DeleteThemeResponse> {
    const deleted = await repository.deleteTheme(database, ownerId, themeId);
    if (!deleted) throw themeNotFound();
    return { deleted: true };
  }

  return { list, get, create, update, remove };
}

export type ThemesService = ReturnType<typeof createThemesService>;
