/**
 * What a sign-in with a provider account (Google, GitHub) may do, decided
 * from what is already known about it. Kept free of I/O so every case can
 * be checked on its own; the service gathers the inputs and acts on the
 * answer.
 *
 * A provider vouching for an email address is not, on its own, enough to
 * take over an account: an account is linked straight away only when its
 * own email was proven here too. Otherwise its owner is asked for a code
 * sent to that address first.
 */

export type OauthLinkRejection =
  "GOOGLE_ACCOUNT_MISMATCH" | "ACCOUNT_DEACTIVATED" | "ACCOUNT_BLOCKED";

export type OauthLinkDecision =
  /** The provider account is linked already: sign its user in. */
  | { kind: "sign_in"; userId: string }
  /** Nobody has this provider account or email: make a new account. */
  | { kind: "create_user" }
  /** An account with this email, proven here, and no link yet: link it. */
  | { kind: "link_verified"; userId: string }
  /** An account with this email, never proven here: ask for a code. */
  | { kind: "challenge"; userId: string }
  | { kind: "reject"; code: OauthLinkRejection };

export interface OauthLinkFacts {
  /** The account linked to this provider account (provider, sub), if any. */
  linkedUser: { id: string; isDeleted: boolean } | null;
  /** The account with the provider's email address, if any. */
  emailUser: {
    id: string;
    isDeleted: boolean;
    emailVerified: boolean;
    /** The provider account it is linked to already, if any. */
    linkedSub: string | null;
  } | null;
  /** Whether the person is blocked (isPersonBlocked, or the account). */
  blocked: boolean;
}

export function decideOauthLink(input: OauthLinkFacts): OauthLinkDecision {
  // First: a blocked person learns nothing else about the accounts.
  if (input.blocked) return { kind: "reject", code: "ACCOUNT_BLOCKED" };

  const { linkedUser, emailUser } = input;
  if (linkedUser) {
    return linkedUser.isDeleted
      ? { kind: "reject", code: "ACCOUNT_DEACTIVATED" }
      : { kind: "sign_in", userId: linkedUser.id };
  }

  if (!emailUser) return { kind: "create_user" };
  if (emailUser.isDeleted) {
    return { kind: "reject", code: "ACCOUNT_DEACTIVATED" };
  }
  // One provider account per user: another one is linked already. Checked
  // before the code is offered, which could only end in the same refusal.
  if (emailUser.linkedSub !== null) {
    return { kind: "reject", code: "GOOGLE_ACCOUNT_MISMATCH" };
  }
  return emailUser.emailVerified
    ? { kind: "link_verified", userId: emailUser.id }
    : { kind: "challenge", userId: emailUser.id };
}

/**
 * An address as the link challenge shows it: the first character of the
 * local part, then "***@" and the domain ("a***@example.com").
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "***";
  return `${email.slice(0, 1)}***@${email.slice(at + 1)}`;
}
