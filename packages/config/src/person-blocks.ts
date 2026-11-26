/**
 * Blocked people (optional).
 *
 * A deployment that runs many sites can refuse an email or phone number
 * everywhere: no sign-in, no sign-up and no sign-in code, on any site. The
 * API asks `isPersonBlocked` before sending a code, before creating an
 * account and when a session starts. The answer is the same as for an
 * account blocked on one site, so it says nothing about other sites.
 *
 * With no provider (a self-hosted install), nobody is blocked this way;
 * each site still blocks its own accounts.
 */

export interface PersonIdentity {
  email?: string | null | undefined;
  phone?: string | null | undefined;
}

export type PersonBlockProvider = (
  person: PersonIdentity,
) => Promise<boolean> | boolean;

let provider: PersonBlockProvider | null = null;

/** Sets (or with null removes) who decides whether a person is blocked. */
export function setPersonBlockProvider(next: PersonBlockProvider | null): void {
  provider = next;
}

/** Whether this email or phone is blocked; false with no provider. */
export async function isPersonBlocked(
  person: PersonIdentity,
): Promise<boolean> {
  if (!provider) return false;
  if (!person.email && !person.phone) return false;
  return await provider(person);
}
