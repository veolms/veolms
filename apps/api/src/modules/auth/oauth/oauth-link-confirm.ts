import { isPersonBlocked } from "@veolms/config";

import { AppError } from "../../../lib/errors.ts";
import type { AuthService } from "../authentication/authentication.service.ts";
import type { OtpService } from "../otp/otp.service.ts";
import type { SessionService } from "../session/session.service.ts";
import { recordAuthEvent } from "../shared/auth-audit.ts";
import type { EstablishedSession, SessionUser } from "../shared/auth.types.ts";
import type { Executor } from "../shared/repository.types.ts";
import { evictCachedUserSessions } from "../shared/session-auth-cache.ts";
import type { OauthLinkRejection } from "./oauth-link-policy.ts";
import {
  consumeOauthLinkChallenge,
  findOpenOauthLinkChallenge,
  lockOauthLinkAccount,
  markEmailVerifiedIfUnset,
} from "./oauth.repository.ts";
import { linkRejection, type OauthSignInRequest } from "./oauth-sign-in.ts";

export interface OauthLinkConfirmInput {
  challengeId: string;
  code: string;
}

export interface OauthLinkConfirmOptions {
  database: Executor;
  authService: Pick<AuthService, "linkOauthAccount" | "requireUser">;
  sessionService: Pick<SessionService, "establishSession">;
  otpService: Pick<OtpService, "assertOtpMatches" | "consumeOtpWithin">;
  /** Refuses when the challenge's provider cannot be used here now. */
  assertProviderAvailable: (provider: string) => Promise<void>;
}

/** The answer for a challenge that is unknown, used or run out. */
function challengeExpired(): AppError {
  return new AppError(
    400,
    "LINK_CHALLENGE_EXPIRED",
    "This code has expired. Sign in with Google again, or use your email.",
  );
}

/** Ends the confirming transaction without keeping anything it wrote. */
class LinkRefused extends Error {
  readonly code: OauthLinkRejection;
  constructor(code: OauthLinkRejection) {
    super(code);
    this.code = code;
  }
}

/** Addresses compared as stored: case is not part of an email here. */
function sameAddress(a: string | null, b: string): boolean {
  return a !== null && a.toLowerCase() === b.toLowerCase();
}

export function createOauthLinkConfirm({
  database,
  authService,
  sessionService,
  otpService,
  assertProviderAvailable,
}: OauthLinkConfirmOptions) {
  /**
   * Confirms a link a provider sign-in held for an email code, and signs
   * in. Both the stored challenge (open, unexpired) and an `oauth_link`
   * code for its account's email are needed: neither alone links anything.
   *
   * The code is proven first, where a wrong guess is counted and recorded.
   * Then one transaction, with the challenge and the account locked, spends
   * the code, marks the email proven, makes the link, uses the challenge up
   * and records it; a refusal on the way keeps none of it.
   */
  async function confirmOauthLink(
    input: OauthLinkConfirmInput,
    request: OauthSignInRequest,
  ): Promise<{
    user: SessionUser & { roles: string[] };
    session: EstablishedSession;
  }> {
    const challenge = await findOpenOauthLinkChallenge(
      database,
      input.challengeId,
      new Date(),
    );
    if (!challenge) throw challengeExpired();
    const provider = challenge.provider;
    const userId = challenge.user_id;
    await assertProviderAvailable(provider);

    const log = (outcome: string) => {
      if (provider === "google") {
        request.logger?.info?.(
          { event: "google_sign_in", outcome },
          "Google sign-in",
        );
      }
    };
    const refuse = async (code: OauthLinkRejection): Promise<never> => {
      await recordAuthEvent(database, {
        event: "link.rejected",
        subjectUserId: userId,
        method: provider,
        reason: code,
        ip: request.ip,
      });
      log(`rejected_${code.toLowerCase()}`);
      throw linkRejection(code);
    };

    // The code went to the address the account had then; one changed since
    // is not what the code proves.
    const account = await authService.requireUser(userId);
    if (!sameAddress(account.email, challenge.provider_email)) {
      throw challengeExpired();
    }
    const email = account.email!;
    if (account.is_deleted) return await refuse("ACCOUNT_DEACTIVATED");
    if (
      account.blocked_at ||
      (await isPersonBlocked({ email: challenge.provider_email })) ||
      (await isPersonBlocked({ email, phone: account.phone_no }))
    ) {
      return await refuse("ACCOUNT_BLOCKED");
    }

    try {
      await otpService.assertOtpMatches(
        email,
        "email",
        "oauth_link",
        input.code,
      );
    } catch (error) {
      if (error instanceof AppError && error.code === "INVALID_CODE") {
        await recordAuthEvent(database, {
          event: "link.challenge_failed",
          subjectUserId: userId,
          method: provider,
          reason: "INVALID_CODE",
          ip: request.ip,
        });
        log("challenge_failed");
      }
      throw error;
    }

    try {
      await database.transaction().execute(async (transaction) => {
        const now = new Date();
        const held = await findOpenOauthLinkChallenge(
          transaction,
          challenge.id,
          now,
          { lock: true },
        );
        if (!held) throw challengeExpired();
        // Deactivated, blocked or readdressed while the code was typed.
        const current = await lockOauthLinkAccount(transaction, userId);
        if (!current || current.is_deleted) {
          throw new LinkRefused("ACCOUNT_DEACTIVATED");
        }
        if (current.blocked_at) throw new LinkRefused("ACCOUNT_BLOCKED");
        if (!sameAddress(current.email, held.provider_email)) {
          throw challengeExpired();
        }

        await otpService.consumeOtpWithin(
          transaction,
          email,
          "email",
          "oauth_link",
          input.code,
        );
        await markEmailVerifiedIfUnset(transaction, userId, now);
        const linked = await authService.linkOauthAccount(
          {
            userId,
            provider,
            providerUserId: held.provider_user_id,
            providerEmail: held.provider_email,
          },
          transaction,
        );
        if (linked === "conflict") {
          throw new LinkRefused("GOOGLE_ACCOUNT_MISMATCH");
        }
        await consumeOauthLinkChallenge(transaction, held.id, now);
        // A link another request made a moment ago recorded itself.
        if (linked === "linked") {
          await recordAuthEvent(transaction, {
            event: "link.created",
            subjectUserId: userId,
            method: "challenge",
            ip: request.ip,
          });
        }
      });
    } catch (error) {
      if (error instanceof LinkRefused) return await refuse(error.code);
      throw error;
    }

    // `/auth/me` answers from a cache that still has the email unproven.
    evictCachedUserSessions(userId);
    const user = await authService.requireUser(userId);
    const session = await sessionService.establishSession(
      user,
      request,
      undefined,
      { authMethod: provider },
    );
    log("challenge_ok");
    return { user: { ...user, roles: session.roles }, session };
  }

  return { confirmOauthLink };
}
