/**
 * Content Security Policy reports from browsers.
 *
 * The website sends a Report-Only policy (apps/web/src/routing/
 * securityHeaders.ts) whose `report-uri` is this API. Browsers then post
 * what the policy would have blocked, so the policy can be checked against
 * real pages before it is enforced.
 *
 * Two formats arrive: the older `application/csp-report`
 * (`{"csp-report": {...}}`, from `report-uri`) and the Reporting API's
 * `application/reports+json` (an array of `{type: "csp-violation", body}`).
 * Both become the same short summary. Addresses are cut to their origin and
 * path: a page or resource address can carry tokens in its query.
 */

export interface CspViolation {
  /** The directive that would have blocked it, e.g. `connect-src`. */
  directive: string;
  /** Origin and path of what was blocked, or a keyword such as `inline`. */
  blocked: string;
  /** Path of the page it happened on. */
  page: string;
  /** Script file and line, when the browser says. */
  source?: string;
  /** Whether the policy was only reporting (it always is for now). */
  disposition?: string;
}

/** At most this many violations are read from one request. */
const MAX_VIOLATIONS_PER_REQUEST = 20;

function text(value: unknown, max = 300): string | undefined {
  return typeof value === "string" && value.length > 0
    ? value.slice(0, max)
    : undefined;
}

/** Origin + path of an absolute address; keywords (inline, eval) as they are. */
export function withoutQuery(address: string | undefined): string {
  if (!address) return "";
  try {
    const url = new URL(address);
    if (url.protocol === "data:" || url.protocol === "blob:") {
      return `${url.protocol}`;
    }
    return `${url.origin}${url.pathname}`.slice(0, 300);
  } catch {
    return address.slice(0, 100);
  }
}

function pathOf(address: string | undefined): string {
  if (!address) return "";
  try {
    return new URL(address).pathname.slice(0, 200);
  } catch {
    return "";
  }
}

function fromFields(fields: Record<string, unknown>): CspViolation | null {
  // report-uri uses kebab-case, the Reporting API camelCase.
  const directive =
    text(fields["effective-directive"]) ??
    text(fields.effectiveDirective) ??
    text(fields["violated-directive"]) ??
    text(fields.violatedDirective);
  if (!directive) return null;
  const blocked = withoutQuery(
    text(fields["blocked-uri"]) ?? text(fields.blockedURL),
  );
  const page = pathOf(text(fields["document-uri"]) ?? text(fields.documentURL));
  const sourceFile = withoutQuery(
    text(fields["source-file"]) ?? text(fields.sourceFile),
  );
  const line = fields["line-number"] ?? fields.lineNumber;
  const disposition = text(fields.disposition, 20);
  return {
    directive: directive.split(" ")[0] ?? directive,
    blocked,
    page,
    ...(sourceFile
      ? {
          source:
            typeof line === "number" ? `${sourceFile}:${line}` : sourceFile,
        }
      : {}),
    ...(disposition ? { disposition } : {}),
  };
}

/** The violations in a report body, in either format; [] when none. */
export function parseCspReports(body: unknown): CspViolation[] {
  let parsed = body;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return [];
    }
  }
  const items: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  const violations: CspViolation[] = [];
  for (const item of items.slice(0, MAX_VIOLATIONS_PER_REQUEST)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const fields =
      record["csp-report"] ??
      (record.type === "csp-violation" ? record.body : undefined);
    if (!fields || typeof fields !== "object") continue;
    const violation = fromFields(fields as Record<string, unknown>);
    if (violation) violations.push(violation);
  }
  return violations;
}

/**
 * Logs each distinct violation once per window and counts the repeats, so
 * one page load that trips the policy fifty times is one log line.
 */
export function createCspReportLog(
  log: (violation: CspViolation & { repeats: number }) => void,
  { windowMs = 10 * 60_000, maxKeys = 2_000 } = {},
) {
  const seen = new Map<string, { at: number; repeats: number }>();
  return function record(violation: CspViolation, now = Date.now()) {
    const key = `${violation.directive} ${violation.blocked} ${violation.page}`;
    const entry = seen.get(key);
    if (entry && now - entry.at < windowMs) {
      entry.repeats += 1;
      return false;
    }
    if (seen.size >= maxKeys) seen.clear();
    seen.set(key, { at: now, repeats: 0 });
    log({ ...violation, repeats: entry?.repeats ?? 0 });
    return true;
  };
}
