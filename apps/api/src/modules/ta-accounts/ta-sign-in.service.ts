import type { DatabaseExecutor, Json } from "@veolms/database";

import { AppError } from "../../lib/errors.ts";
import { findNoticesSender } from "../notices/index.ts";
import * as repository from "./ta-accounts.repository.ts";

/**
 * Signing in to a TA account: its one-time code never goes by email. It is
 * written into the notices chat of the learner account the TA is linked to
 * (its "main" account), by whoever holds that account. Auth asks here; the
 * code itself is made, stored, limited and checked by auth as usual.
 */

export interface TaSignInTarget {
  taUserId: string;
  email: string;
  mainUserId: string;
  /** Whose chats get the code: the main learner, or an admin signing in. */
  deliverToUserId: string;
  /** Set while an admin asked to sign in as this TA ("Sign in as this TA"). */
  byAdminUserId: string | null;
}

/** How long an admin's "Sign in as this TA" stays open. */
export const ADMIN_SIGN_IN_WINDOW_MINUTES = 15;

function adminClaimSince(): Date {
  return new Date(Date.now() - ADMIN_SIGN_IN_WINDOW_MINUTES * 60_000);
}

/** Why a TA account cannot get a code now (the admin's to fix). */
export function taCannotSignIn(): AppError {
  return new AppError(
    403,
    "TA_SIGN_IN_UNAVAILABLE",
    "This account can't get a sign-in code right now. Ask an admin.",
  );
}

export function taUsesChatCode(): AppError {
  return new AppError(
    403,
    "TA_SIGN_IN_BY_CODE_ONLY",
    "This account signs in with a code only. Enter its email to get one.",
  );
}

/**
 * Worded like WhatsApp's verification-code messages, code first (it is all
 * a push shows). The web app draws this exact text as a code card with a
 * "Copy code" button (apps/web/src/chat/SignInCodeNotice.tsx): change both
 * together.
 */
export function codeMessage(email: string, code: string, minutes: number) {
  return [
    `${code} is your sign-in code for ${email}. For your security, do not share this code.`,
    "",
    `This code expires in ${minutes} minutes.`,
  ].join("\n");
}

export function usedCodeMessage(email: string) {
  return `A sign-in code for ${email} was here. It has been used.`;
}

export function replacedCodeMessage(email: string) {
  return `A sign-in code for ${email} was here. A newer code replaced it.`;
}

/** "Chrome on Windows" from a user agent; null when it says nothing clear. */
export function describeDevice(userAgent: string | null): string | null {
  if (!userAgent) return null;
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /OPR\/|Opera/.test(userAgent)
      ? "Opera"
      : /Brave/.test(userAgent)
        ? "Brave"
        : /Firefox\//.test(userAgent)
          ? "Firefox"
          : /Chrome\//.test(userAgent)
            ? "Chrome"
            : /Safari\//.test(userAgent)
              ? "Safari"
              : null;
  const system = /Android/.test(userAgent)
    ? "Android"
    : /iPhone|iPad|iPod/.test(userAgent)
      ? "iPhone"
      : /Windows/.test(userAgent)
        ? "Windows"
        : /Mac OS X|Macintosh/.test(userAgent)
          ? "Mac"
          : /Linux/.test(userAgent)
            ? "Linux"
            : null;
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system;
}

export function signedInMessage(email: string, device: string | null) {
  return [
    `New sign-in to ${email}${device ? ` (${device})` : ""}.`,
    "Not you? Tell an admin right away.",
  ].join("\n");
}

export function createTaSignInService(database: DatabaseExecutor) {
  async function record(
    subjectUserId: string,
    action: string,
    extra: {
      actorUserId?: string | null;
      ip?: string | null;
      userAgent?: string | null;
      details?: Record<string, Json>;
    } = {},
  ) {
    try {
      await repository.insertAuditEvent(database, {
        subjectUserId,
        actorUserId: extra.actorUserId ?? subjectUserId,
        action,
        ipAddress: extra.ip ?? null,
        userAgent: extra.userAgent ?? null,
        details: extra.details ?? {},
      });
    } catch {
      // The log must never stop a sign-in.
    }
  }

  return {
    /**
     * The TA account a sign-in address belongs to, or null for any other
     * address. Throws when it is a TA account that cannot get a code now:
     * suspended, removed, not linked, or its main account deleted.
     */
    async resolveCodeTarget(
      email: string,
      requester: { ip?: string | null | undefined } = {},
    ): Promise<TaSignInTarget | null> {
      const account = await repository.findTaAccountByEmail(database, email);
      if (!account) return null;
      const reason = account.is_deleted
        ? "removed"
        : account.status !== "active"
          ? "suspended"
          : !account.main_user_id
            ? "not_linked"
            : account.main_is_deleted
              ? "main_deleted"
              : null;
      if (reason || !account.email || !account.main_user_id) {
        await record(account.user_id, "sign_in.code_refused", {
          actorUserId: null,
          ip: requester.ip ?? null,
          details: { reason: reason ?? "no_email" },
        });
        throw taCannotSignIn();
      }
      const claim = await repository.findAdminSignInClaim(
        database,
        account.user_id,
        adminClaimSince(),
      );
      return {
        taUserId: account.user_id,
        email: account.email,
        mainUserId: account.main_user_id,
        deliverToUserId: claim?.adminUserId ?? account.main_user_id,
        byAdminUserId: claim?.adminUserId ?? null,
      };
    },

    /**
     * Throws when the account is a TA account that may not sign in now
     * (a code sent before an admin suspended or unlinked it). Returns
     * whether it is a TA account at all.
     */
    async assertMaySignIn(userId: string): Promise<boolean> {
      const account = await repository.findTaAccount(database, userId);
      if (!account) return false;
      if (
        account.status !== "active" ||
        !account.main_user_id ||
        account.main_is_deleted
      ) {
        throw taCannotSignIn();
      }
      return true;
    },

    /** Whether the account is a TA account (its profile is the admin's). */
    isTaAccount(userId: string) {
      return repository.isTaAccount(database, userId);
    },

    /**
     * Writes the code into the main account's notices chat. The previous
     * code's message (if any) says it was replaced. Throws 503 when chat
     * cannot take it; the caller then drops the code.
     */
    async deliverCode(
      target: TaSignInTarget,
      code: string,
      expiresInMinutes: number,
      requester: { ip?: string | null | undefined } = {},
    ): Promise<void> {
      const sender = findNoticesSender(database);
      if (!sender) {
        throw new AppError(
          503,
          "OTP_DELIVERY_FAILED",
          "We could not deliver a verification code. Please try again later.",
        );
      }
      const previous = await repository.findLastCodeMessage(
        database,
        target.taUserId,
      );
      const sent = await sender.send(
        target.deliverToUserId,
        codeMessage(target.email, code, expiresInMinutes),
      );
      await repository.setLastCodeMessage(database, target.taUserId, sent);
      if (previous) {
        await sender
          .edit(
            previous.roomId,
            previous.seq,
            replacedCodeMessage(target.email),
          )
          .catch(() => undefined);
      }
      await record(target.taUserId, "sign_in.code_sent", {
        actorUserId: target.byAdminUserId,
        ip: requester.ip ?? null,
        ...(target.byAdminUserId
          ? { details: { toAdminUserId: target.byAdminUserId } }
          : {}),
      });
    },

    /**
     * After a TA account signed in: its code's message says "used", the
     * main account is told of the new sign-in, and the log records it.
     */
    async afterSignIn(
      taUserId: string,
      request: { ip?: string | null; userAgent?: string | null },
    ): Promise<void> {
      const account = await repository.findTaAccount(database, taUserId);
      if (!account) return;
      // An admin's "Sign in as this TA": the log says who, and the notice
      // goes to that admin (the learner's chats never had this code).
      const claim = await repository.findAdminSignInClaim(
        database,
        taUserId,
        adminClaimSince(),
      );
      await record(taUserId, "sign_in.succeeded", {
        actorUserId: claim?.adminUserId ?? taUserId,
        ip: request.ip ?? null,
        userAgent: request.userAgent ?? null,
        ...(claim ? { details: { byAdminUserId: claim.adminUserId } } : {}),
      });
      const sender = findNoticesSender(database);
      if (!sender || !account.email) return;
      const last = await repository.findLastCodeMessage(database, taUserId);
      try {
        if (last) {
          await sender.edit(
            last.roomId,
            last.seq,
            usedCodeMessage(account.email),
          );
          await repository.setLastCodeMessage(database, taUserId, null);
        }
        const notify = claim
          ? claim.adminUserId
          : account.main_user_id && !account.main_is_deleted
            ? account.main_user_id
            : null;
        if (notify) {
          await sender.send(
            notify,
            signedInMessage(
              account.email,
              describeDevice(request.userAgent ?? null),
            ),
          );
        }
      } catch {
        // A notice that fails must not undo the sign-in.
      }
    },

    /** A TA account tried a way in it does not have (Google, a phone). */
    async refusedProvider(
      taUserId: string,
      provider: string,
      request: { ip?: string | null; userAgent?: string | null } = {},
    ) {
      await record(taUserId, "sign_in.blocked_provider", {
        actorUserId: null,
        ip: request.ip ?? null,
        userAgent: request.userAgent ?? null,
        details: { provider },
      });
    },

    record,
  };
}

export type TaSignInService = ReturnType<typeof createTaSignInService>;
