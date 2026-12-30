/**
 * The learner-code step (chat-first design 6.2): every VeoAI answer and
 * error passes here before it leaves the server. Learner ids become codes
 * like `L-K7QF2M` (one per staff person and learner, kept in
 * `learner_codes`), and every personal field is dropped.
 */
import { randomInt } from "node:crypto";
import type { StudentDetailResponse } from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { decryptSecret, encryptSecret } from "../../../lib/secret-crypto.ts";
import type { AppReader } from "../actions/act-as.ts";

/** Keys that never leave in a VeoAI answer, wherever they sit. */
export const PERSONAL_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "firstName",
  "lastName",
  "fullName",
  "displayName",
  "displayUsername",
  "studentName",
  "studentEmail",
  "learnerName",
  "learnerEmail",
  "buyerName",
  "buyerEmail",
  "userName",
  "userEmail",
  "userId",
  "phoneNo",
  "phoneNumber",
  "avatarSrcSet",
  "email",
  "phone",
  "mobile",
  "avatar",
  "avatarUrl",
  "photo",
  "username",
  "address",
  "ip",
  "ipAddress",
  "reference",
  "paymentReference",
  "certificateCode",
  "verifyUrl",
]);

/** Keys that hold learner ids, and the key their codes go under. */
const LEARNER_ID_FIELDS: Readonly<Record<string, string>> = {
  learnerId: "learnerCode",
  learnerIds: "learnerCodes",
  studentId: "learnerCode",
  studentIds: "learnerCodes",
};

// No 0/O or 1/I: a person may read a code aloud or type it.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const learnerCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^L-[A-HJ-NP-Z2-9]{6}$/u, "A learner code looks like L-K7QF2M.");

/** One learner as staff see them. The route says the username when it finds
 * nobody: an app must not hear it. */
export async function readStudent(
  api: AppReader,
  username: string,
): Promise<StudentDetailResponse> {
  try {
    return (await api.get(
      `/students/${encodeURIComponent(username)}`,
    )) as StudentDetailResponse;
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 404)
      throw learnerNotFound();
    throw error;
  }
}

/** A next page's address holds the last learner's id: it goes out locked. */
export const lockedCursor = (cursor: string | null) =>
  cursor && encryptSecret(cursor);
export function openCursor(locked: string | undefined): string | undefined {
  try {
    return locked && decryptSecret(locked);
  } catch {
    throw new AppError(
      400,
      "BAD_CURSOR",
      "This cursor is not one of ours. Start again without it.",
    );
  }
}

export const learnerNotFound = () =>
  new AppError(
    404,
    "LEARNER_NOT_FOUND",
    "No such learner. Use learners_read, find, with a whole email, phone number or username.",
  );

export function newLearnerCode(): string {
  let code = "L-";
  for (let index = 0; index < 6; index += 1)
    code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

type CodesFor = (learnerIds: readonly string[]) => Promise<Map<string, string>>;

function learnerIdsIn(value: unknown, found: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) learnerIdsIn(item, found);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, inner] of Object.entries(value)) {
    if (key in LEARNER_ID_FIELDS)
      for (const id of [inner].flat())
        if (typeof id === "string") found.add(id);
    learnerIdsIn(inner, found);
  }
}

function mapped(value: unknown, codes: Map<string, string>): unknown {
  if (Array.isArray(value)) return value.map((item) => mapped(item, codes));
  if (!value || typeof value !== "object" || value instanceof Date)
    return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (PERSONAL_FIELDS.has(key)) continue;
    const codeKey = LEARNER_ID_FIELDS[key];
    if (codeKey)
      out[codeKey] = Array.isArray(inner)
        ? inner.map((id) => codes.get(id as string) ?? null)
        : (codes.get(inner as string) ?? null);
    else out[key] = mapped(inner, codes);
  }
  return out;
}

/** The answer with learner ids swapped for this staff person's codes. */
export async function toLearnerCodes(
  value: unknown,
  codesFor: CodesFor,
): Promise<unknown> {
  const ids = new Set<string>();
  learnerIdsIn(value, ids);
  const codes = ids.size ? await codesFor([...ids]) : new Map();
  return mapped(value, codes);
}

// Bounded: open-ended runs take quadratic time on a long text with no match.
const EMAIL = /[^\s@"]{1,64}@[^\s@"]{1,255}\.[a-z]{2,}/iu;
// Ten or more digits with spaces, dashes, dots or brackets between. UUIDs
// and ISO dates are taken out first, so their digits do not count.
const PHONE = /(?<!\w)\+?\(?\d(?:[ .()-]{0,3}\d){9,}(?!\w)/u;
const NOT_PHONE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?/giu;

function hasPersonalKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasPersonalKey);
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(
    ([key, inner]) => PERSONAL_FIELDS.has(key) || hasPersonalKey(inner),
  );
}

const FIXED_TEXT: Readonly<Record<number, string>> = {
  400: "The input was refused.",
  403: "Not allowed.",
  404: "Not found.",
  409: "This conflicts with how things are now.",
};

/** Refusals whose words hold a learner's name or username. */
const NAMES_A_LEARNER = new Set([
  "STUDENT_NOT_FOUND",
  "CERTIFICATE_PROFILE_NAME",
]);

/**
 * An error that could carry a learner's name, email, phone or personal field
 * leaves as a fixed text with the same status and code. Other errors pass
 * unchanged; the app's error handler already hides unexpected ones.
 */
export function safeError(error: unknown): unknown {
  if (!(error instanceof AppError)) return error;
  const text = JSON.stringify([error.message, error.issues, error.details]);
  if (
    !NAMES_A_LEARNER.has(error.code) &&
    !EMAIL.test(text) &&
    !PHONE.test(text.replace(NOT_PHONE, " ")) &&
    !hasPersonalKey(error.details)
  )
    return error;
  return new AppError(
    error.statusCode,
    error.code,
    FIXED_TEXT[error.statusCode] ?? "The request was refused.",
  );
}
