import crypto from "node:crypto";

import type { AcademyBrandResponse } from "@veolms/contracts";
import { isPersonBlocked, siteSettings } from "@veolms/config";
import { googleConnectedEmail, type EmailService } from "@veolms/services";

import { config } from "../../../config.ts";
import { AppError } from "../../../lib/errors.ts";
import type { AuthService } from "../authentication/authentication.service.ts";
import type { OtpService } from "../otp/otp.service.ts";
import { accountBlockedError } from "../session/session.service.ts";
import type { SessionService } from "../session/session.service.ts";
import { recordAuthEvent } from "../shared/auth-audit.ts";
import type {
  AuthLogger,
  EstablishedSession,
  SessionUser,
} from "../shared/auth.types.ts";
import type { SessionLocation } from "../shared/request-location.ts";
import type { Executor } from "../shared/repository.types.ts";
import {
  decideOauthLink,
  maskEmail,
  type OauthLinkRejection,
} from "./oauth-link-policy.ts";
import {
  normalizeOauthProfile,
  type OauthProfile,
  type OauthProviderName,
} from "./oauth.provider.ts";
import {
  insertOauthLinkChallenge,
  OAUTH_LINK_CHALLENGE_TTL_MS,
} from "./oauth.repository.ts";

/** The request a provider sign-in comes with. */
export interface OauthSignInRequest {
  ip: string;
  userAgent: string | null;
  existingSessionToken?: string | null;
  location?: SessionLocation | null;
  /** For one line per outcome, and a failed email; never personal details. */
  logger?: AuthLogger;
}

/** A sign-in held for an email code (see `oauthLinkChallengeResponseSchema`). */
export interface OauthLinkChallenge {
  challengeId: string;
  maskedEmail: string;
}

export type OauthSignInResult =
  | {
      /** Whether an account was made for this sign-in. */
      created: boolean;
      user: SessionUser & { roles: string[] };
      session: EstablishedSession;
    }
  | { challenge: OauthLinkChallenge };

export interface OauthSignInOptions {
  database: Executor;
  authService: AuthService;
  sessionService: SessionService;
  /** Sends the code that confirms a held link. */
  otpService: Pick<OtpService, "sendOauthLinkOtp">;
  /** Sends the "Google was connected" notice. */
  email: Pick<EmailService, "send">;
  /** The academy's name and logo, which its emails carry. */
  getAcademyBrand: () => Promise<AcademyBrandResponse>;
}

/** The answer to a refused link; learners see one generic message. */
function linkRejection(code: OauthLinkRejection): AppError {
  switch (code) {
    case "ACCOUNT_BLOCKED":
      return accountBlockedError();
    case "ACCOUNT_DEACTIVATED":
      return new AppError(
        403,
        "ACCOUNT_DEACTIVATED",
        "This account has been deactivated.",
      );
    case "GOOGLE_ACCOUNT_MISMATCH":
      return new AppError(
        409,
        "GOOGLE_ACCOUNT_MISMATCH",
        "Google sign-in isn't available right now. Use your email to continue.",
      );
  }
}

export function createOauthSignIn({
  database,
  authService,
  sessionService,
  otpService,
  email,
  getAcademyBrand,
}: OauthSignInOptions) {
  /**
   * Signs in with a provider account, linking or creating an account as
   * `decideOauthLink` allows. Shared by the code flow, One Tap and
   * registration; `newAccount` is registration's choice of username and
   * name, used only when an account is created.
   *
   * Every fact is read first and the blocked check is made before anything
   * is written, so a refused sign-in leaves no link, account or session
   * behind. An account whose email was never proven here is not linked: a
   * code goes to that address instead and the answer is a `challenge`.
   */
  async function signInWithProvider(
    provider: OauthProviderName,
    providerProfile: OauthProfile,
    request: OauthSignInRequest,
    options: {
      authMethod: string;
      newAccount?: { username?: string; displayName?: string };
      /** Registration refuses a provider account that is linked already. */
      refuseKnownAccount?: boolean;
    },
  ): Promise<OauthSignInResult> {
    // Every lookup and the account created below use the stored form of the
    // address. The providers' own functions already return it that way; a
    // profile can also reach here from a caller's own verifier.
    const profile = normalizeOauthProfile(providerProfile);
    const log = (outcome: string) => {
      if (provider === "google") {
        request.logger?.info?.(
          { event: "google_sign_in", outcome },
          "Google sign-in",
        );
      }
    };

    const linkedUser = await authService.findUserByOauthAccountIncludingDeleted(
      provider,
      profile.providerUserId,
    );
    const emailUser = linkedUser
      ? undefined
      : ((await authService.findVerifiedUserByEmail(profile.email)) ??
        (await authService.findUserByIdentifierIncludingDeleted(
          profile.email,
          "email",
        )));
    const linkedSub = emailUser
      ? await authService.findOauthSubForUser(emailUser.id, provider)
      : null;
    const account: SessionUser | undefined = linkedUser ?? emailUser;
    const blocked =
      (await isPersonBlocked({ email: profile.email })) ||
      Boolean(account?.blocked_at) ||
      (account !== undefined &&
        (await isPersonBlocked({
          email: account.email,
          phone: account.phone_no,
        })));

    const decision = decideOauthLink({
      linkedUser: linkedUser
        ? { id: linkedUser.id, isDeleted: linkedUser.is_deleted }
        : null,
      emailUser: emailUser
        ? {
            id: emailUser.id,
            isDeleted: emailUser.is_deleted,
            emailVerified: Boolean(emailUser.email_verified_at),
            linkedSub,
          }
        : null,
      blocked,
    });

    const reject = async (
      code: OauthLinkRejection,
      subjectUserId: string | null,
    ): Promise<never> => {
      await recordAuthEvent(database, {
        event: "link.rejected",
        subjectUserId,
        method: provider,
        reason: code,
        ip: request.ip,
      });
      log(`rejected_${code.toLowerCase()}`);
      throw linkRejection(code);
    };

    let user: SessionUser;
    let created = false;
    switch (decision.kind) {
      case "reject":
        return await reject(decision.code, account?.id ?? null);

      case "challenge": {
        // An account matched by email has one.
        const accountEmail = emailUser!.email!;
        const challengeId = crypto.randomUUID();
        await insertOauthLinkChallenge(database, {
          id: challengeId,
          userId: decision.userId,
          provider,
          providerUserId: profile.providerUserId,
          providerEmail: profile.email,
          expiresAt: new Date(Date.now() + OAUTH_LINK_CHALLENGE_TTL_MS),
        });
        await otpService.sendOauthLinkOtp(accountEmail, { ip: request.ip });
        await recordAuthEvent(database, {
          event: "link.challenge_sent",
          subjectUserId: decision.userId,
          method: provider,
          ip: request.ip,
        });
        log("challenge");
        return {
          challenge: { challengeId, maskedEmail: maskEmail(accountEmail) },
        };
      }

      case "sign_in":
        if (options.refuseKnownAccount) {
          throw new AppError(
            400,
            "LOGIN_REQUIRED",
            `A ${provider} account is already registered. Please log in instead.`,
          );
        }
        await authService.recordOauthSignIn({
          provider,
          providerUserId: profile.providerUserId,
          providerEmail: profile.email,
        });
        user = linkedUser!;
        break;

      case "link_verified": {
        const outcome = await authService.linkOauthAccount({
          userId: decision.userId,
          provider,
          providerUserId: profile.providerUserId,
          providerEmail: profile.email,
        });
        if (outcome === "conflict") {
          return await reject("GOOGLE_ACCOUNT_MISMATCH", decision.userId);
        }
        user = emailUser!;
        // A link another request made a moment ago: that request told the
        // owner and recorded it.
        if (outcome === "linked") {
          await recordAuthEvent(database, {
            event: "link.created",
            subjectUserId: user.id,
            method: "auto_verified",
            ip: request.ip,
          });
          if (provider === "google" && user.email) {
            await sendGoogleConnectedEmail(user.email, request.logger);
          }
        }
        break;
      }

      case "create_user": {
        const localPart = profile.email.split("@")[0] || "oauth_user";
        const username = await authService.generateUniqueUsername(
          options.newAccount?.username || profile.username || localPart,
        );
        const userId = await authService.createUser({
          email: profile.email,
          phoneNo: null,
          username,
          displayName:
            options.newAccount?.displayName || profile.name || localPart,
          emailVerified: true,
          phoneVerified: false,
          oauth: {
            provider,
            providerUserId: profile.providerUserId,
            providerEmail: profile.email,
          },
          avatarSourceUrl: profile.pictureUrl,
          avatarSource: provider,
        });
        await recordAuthEvent(database, {
          event: "link.created",
          subjectUserId: userId,
          method: "new_account",
          ip: request.ip,
        });
        user = await authService.requireUser(userId);
        created = true;
        break;
      }
    }

    if (!created) {
      await authService.syncProviderAvatar(
        user.id,
        provider,
        profile.pictureUrl,
      );
      user = await authService.requireUser(user.id);
    }

    const session = await sessionService.establishSession(
      user,
      request,
      undefined,
      { authMethod: options.authMethod },
    );
    log(decision.kind);
    return { created, user: { ...user, roles: session.roles }, session };
  }

  /**
   * Tells the owner Google was linked to their account on its own. A
   * failure is logged and the sign-in goes on: the link is made already.
   */
  async function sendGoogleConnectedEmail(
    to: string,
    logger: AuthLogger | undefined,
  ): Promise<void> {
    try {
      const brand = await getAcademyBrand();
      await email.send(
        to,
        googleConnectedEmail({
          academyName: brand.name,
          logoUrl: brand.logoUrl,
          settingsUrl: new URL(
            "/settings/security",
            siteSettings(config).webUrl,
          ).toString(),
        }),
      );
    } catch (error) {
      logger?.warn(
        { err: error instanceof Error ? error.message : "unknown" },
        "Could not send the Google connected email",
      );
    }
  }

  return { signInWithProvider };
}
