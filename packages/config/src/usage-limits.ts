/**
 * Usage limits (optional).
 *
 * Before an action that adds to what a site uses (an upload that takes
 * storage, a team invitation, a marketing send, a new or published course),
 * the API asks `checkUsage` whether the site may add that much more. A
 * deployment that sells plans sets a provider with `setUsageLimitsProvider`
 * and answers from its own limits; the answer can refuse with a message the
 * person sees.
 *
 * With no provider (a self-hosted install), every action is allowed.
 */

export type UsageKind =
  /** Bytes a new upload will store. */
  | "storage_bytes"
  /** People added to the team. */
  | "team_seats"
  /** Marketing emails about to be sent. */
  | "marketing_emails"
  /** Courses created. */
  | "courses"
  /** Courses published. */
  | "published_courses";

export interface UsageRequest {
  kind: UsageKind;
  /** How much more the action adds (bytes, people, emails, courses). */
  amount: number;
}

export type UsageDecision =
  | { allowed: true }
  | {
      allowed: false;
      /** Shown to the person: what limit was reached and what to do. */
      message: string;
    };

export type UsageLimitsProvider = (
  request: UsageRequest,
) => Promise<UsageDecision> | UsageDecision;

let provider: UsageLimitsProvider | null = null;

/** Sets (or with null removes) who decides usage limits. */
export function setUsageLimitsProvider(next: UsageLimitsProvider | null): void {
  provider = next;
}

const ALLOWED: UsageDecision = { allowed: true };

/** Whether the site may add `amount` more of `kind`; allowed with no provider. */
export async function checkUsage(
  request: UsageRequest,
): Promise<UsageDecision> {
  if (!provider) return ALLOWED;
  return await provider(request);
}
