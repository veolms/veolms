import { signInHandoffProvider } from "@veolms/config";

import { AppError } from "../../../lib/errors.ts";
import type { AuthService } from "../authentication/authentication.service.ts";
import type { SessionService } from "../session/session.service.ts";
import type { SessionLocation } from "../shared/request-location.ts";

/**
 * Signs in someone handed over from another site of the same deployment
 * (see `setSignInHandoffProvider`): the provider spends the token and says
 * who they are; their account here is found by that verified email or
 * mobile, or made, and a session starts as after a code.
 *
 * A new account here is made the way setup makes the first one: if the site
 * has no account yet, it becomes the administrator (an academy's owner
 * arriving from its launch); otherwise it is an ordinary learner's.
 *
 * When the provider names the account (`userId`), that account is signed in
 * and no other is found or made; the provider may also end the session
 * sooner and start it as having passed its second factor.
 */
export function createHandoffService({
  authService,
  sessionService,
}: {
  authService: AuthService;
  sessionService: SessionService;
}) {
  async function signIn(
    token: string,
    request: {
      ip: string;
      userAgent: string | null;
      existingSessionToken?: string | null;
      location?: SessionLocation | null;
    },
  ) {
    const provider = signInHandoffProvider();
    if (!provider) {
      throw new AppError(404, "NOT_FOUND", "Route not found.");
    }
    const person = await provider(token);
    const invalid = () =>
      new AppError(
        401,
        "HANDOFF_INVALID",
        "This sign-in link has expired or was already used. Sign in instead.",
      );
    if (!person) throw invalid();
    const sessionOptions = {
      ...(person.sessionExpiresAt
        ? { expiresAt: person.sessionExpiresAt }
        : {}),
      ...(person.secondFactorVerified ? { secondFactorVerified: true } : {}),
    };

    if (person.userId) {
      const named = await authService.findUserById(person.userId);
      if (!named) throw invalid();
      const session = await sessionService.establishSession(
        named,
        request,
        undefined,
        sessionOptions,
      );
      return { user: { ...named, roles: session.roles }, session };
    }

    if (!person.email && !person.phoneNo) throw invalid();

    const identifierType = person.email ? "email" : "phone";
    const identifier = (person.email ?? person.phoneNo)!;
    const existing = await authService.findUserByIdentifierIncludingDeleted(
      identifier,
      identifierType,
    );
    if (existing?.is_deleted) {
      throw new AppError(
        403,
        "ACCOUNT_DEACTIVATED",
        "This account has been deactivated.",
      );
    }

    const userId =
      existing?.id ??
      (await authService.createUser({
        email: person.email,
        phoneNo: person.phoneNo,
        username: await authService.generateUniqueUsername(
          person.email?.split("@")[0] ?? person.displayName,
        ),
        displayName: person.displayName,
        emailVerified: Boolean(person.email),
        phoneVerified: Boolean(person.phoneNo),
        allowBootstrapAdmin: true,
      }));

    const user = await authService.requireUser(userId);
    const session = await sessionService.establishSession(
      user,
      request,
      undefined,
      sessionOptions,
    );
    return { user: { ...user, roles: session.roles }, session };
  }

  return { signIn };
}
