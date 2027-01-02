import type {
  CreateTaAccountRequest,
  TaAccount,
  TaAccountOfMainResponse,
  TaActivityQuery,
  TaActivityResponse,
  TaAdminSignInResponse,
  UpdateTaAccountRequest,
} from "@veolms/contracts";
import {
  grantPlatformRole,
  revokePlatformRole,
  TA_ROLE_ID,
  TA_ROLE_NAME,
  type Database,
  type Json,
} from "@veolms/database";
import type { Kysely } from "kysely";

import { config } from "../../config.ts";
import { AppError } from "../../lib/errors.ts";
import type { AuthService, SessionService } from "../auth/index.ts";
import { evictCachedUserSessions } from "../auth/index.ts";
import type { TeamMembersService } from "../team/index.ts";
import { findNoticesSender } from "../notices/index.ts";
import * as repository from "./ta-accounts.repository.ts";
import { ADMIN_SIGN_IN_WINDOW_MINUTES } from "./ta-sign-in.service.ts";

/** Who asked, for the audit log. */
export interface TaRequestMeta {
  actorUserId: string;
  ip?: string | null;
  userAgent?: string | null;
}

function iso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function notFound(): AppError {
  return new AppError(404, "TA_ACCOUNT_NOT_FOUND", "TA account not found.");
}

/**
 * The address a new TA account is offered: the learner's first name at the
 * academy's own domain ("farhan@procodrr.com").
 */
export function suggestTaEmail(
  displayName: string,
  webUrl: string,
): string | null {
  const first = displayName
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .split(/\s+/)[0]
    ?.toLowerCase()
    .replace(/[^a-z0-9._-]/g, "");
  let host: string;
  try {
    host = new URL(webUrl).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
  if (!first || !host.includes(".") || host === "localhost") return null;
  return `${first}@${host}`;
}

/**
 * TA accounts as admins manage them (TA_ROLE_PLAN.md §8): made from a
 * learner's student page, linked to that learner (its "main" account),
 * suspended, relinked or removed. What a TA may do is its team roles: "TA"
 * always, more through the usual team roles (and their checks).
 */
export function createTaAccountsService({
  database,
  authService,
  sessionService,
  members,
}: {
  database: Kysely<Database>;
  authService: Pick<AuthService, "createUser" | "generateUniqueUsername">;
  sessionService: Pick<SessionService, "revokeAllSessions">;
  members: Pick<TeamMembersService, "setMemberRoles">;
}) {
  async function audit(
    subjectUserId: string,
    action: string,
    meta: TaRequestMeta | null,
    details: Record<string, Json> = {},
  ) {
    try {
      await repository.insertAuditEvent(database, {
        subjectUserId,
        actorUserId: meta?.actorUserId ?? null,
        action,
        ipAddress: meta?.ip ?? null,
        userAgent: meta?.userAgent ?? null,
        details,
      });
    } catch {
      // The log never stops the change it records.
    }
  }

  async function present(row: repository.TaAccountRow): Promise<TaAccount> {
    const roles = await repository.listTeamRoles(database, row.user_id);
    return {
      userId: row.user_id,
      username: row.username,
      displayName: row.display_name,
      email: row.email ?? "",
      avatarUrl: row.avatar_data_url,
      title: row.team_title,
      status: row.status,
      main: row.main_user_id
        ? {
            userId: row.main_user_id,
            username: row.main_username ?? "",
            displayName: row.main_display_name ?? "",
            email: row.main_email,
            avatarUrl: row.main_avatar_data_url,
          }
        : null,
      mainState: !row.main_user_id
        ? "none"
        : row.main_is_deleted
          ? "deleted"
          : "ok",
      roles: roles.map((role) => ({
        id: role.id,
        name: role.name,
        isSystem: role.is_system,
      })),
      hasExtraRoles: repository.holdsRoleBeyondTa(roles),
      lastSignInAt: iso(row.last_sign_in_at),
      createdAt: row.created_at.toISOString(),
    };
  }

  async function requireAccount(userId: string) {
    const row = await repository.findTaAccount(database, userId);
    if (!row || row.is_deleted) throw notFound();
    return row;
  }

  /** A learner that can be a TA's main account. */
  async function requireMain(mainUserId: string, taUserId?: string) {
    const main = await repository.findPerson(database, mainUserId);
    if (!main || main.is_deleted) {
      throw new AppError(404, "USER_NOT_FOUND", "That learner was not found.");
    }
    if (
      mainUserId === taUserId ||
      (await repository.isTaAccount(database, mainUserId))
    ) {
      throw new AppError(
        409,
        "TA_MAIN_INVALID",
        "A TA account can't be the main account of another TA account.",
      );
    }
    const linked = await repository.findTaAccountByMain(database, mainUserId);
    if (linked && linked.user_id !== taUserId) {
      throw new AppError(
        409,
        "TA_ALREADY_LINKED",
        "This learner already has a TA account.",
      );
    }
    return main;
  }

  /** Signs the TA out everywhere (now, not at the session's next check). */
  async function endSessions(userId: string) {
    await sessionService.revokeAllSessions(userId);
    evictCachedUserSessions(userId);
  }

  /** A notice in a learner's notices chat; never stops the change. */
  async function tellMain(mainUserId: string | null, body: string) {
    if (!mainUserId) return;
    const sender = findNoticesSender(database);
    if (!sender) return;
    await sender.send(mainUserId, body).catch(() => undefined);
  }

  return {
    async list(): Promise<TaAccount[]> {
      const rows = await repository.listTaAccounts(database);
      return await Promise.all(rows.map(present));
    },

    async get(userId: string): Promise<TaAccount> {
      return await present(await requireAccount(userId));
    },

    async getByMain(mainUserId: string): Promise<TaAccountOfMainResponse> {
      const row = await repository.findTaAccountByMain(database, mainUserId);
      if (row) return { account: await present(row), suggestedEmail: null };
      const main = await repository.findPerson(database, mainUserId);
      return {
        account: null,
        suggestedEmail: main
          ? suggestTaEmail(main.display_name, config.WEB_URL)
          : null,
      };
    },

    async create(
      input: CreateTaAccountRequest,
      meta: TaRequestMeta,
    ): Promise<TaAccount> {
      const main = await requireMain(input.mainUserId);
      const email = input.email.trim().toLowerCase();
      if (await repository.emailInUse(database, email)) {
        throw new AppError(
          409,
          "EMAIL_TAKEN",
          "An account already uses this email. Choose another.",
        );
      }
      const username = await authService.generateUniqueUsername(
        `${email.split("@")[0] ?? "ta"}_ta`,
      );
      const displayName = input.displayName?.trim() || main.display_name;

      const userId = await authService.createUser(
        {
          email,
          phoneNo: null,
          username,
          displayName,
          // The admin vouches for the address; no code ever goes to it.
          emailVerified: true,
          phoneVerified: false,
        },
        async (trx, newUserId) => {
          await repository.insertTaAccount(trx, {
            userId: newUserId,
            mainUserId: main.id,
            createdBy: meta.actorUserId,
          });
          // The learner's own picture: nobody retypes or re-uploads it.
          await repository.setTaProfile(trx, newUserId, {
            avatarUrl: main.avatar_data_url,
            // The badge on its posts and messages; a team title like any
            // other, so admins may change it on the Team page.
            teamTitle: TA_ROLE_NAME,
          });
          await grantPlatformRole(trx, {
            userId: newUserId,
            roleId: TA_ROLE_ID,
            createdBy: meta.actorUserId,
          });
        },
        "staff_as_ta",
      );

      const extraRoleIds = (input.extraRoleIds ?? []).filter(
        (id) => id !== TA_ROLE_ID,
      );
      if (extraRoleIds.length > 0) {
        // The team's own checks: no role the admin could not give.
        await members.setMemberRoles(meta.actorUserId, userId, [
          TA_ROLE_ID,
          ...extraRoleIds,
        ]);
      }

      await audit(userId, "ta.created", meta, {
        mainUserId: main.id,
        email,
        extraRoleIds,
      });
      await tellMain(
        main.id,
        [
          `You're now a TA. Sign in as ${email} to answer learners' questions.`,
          "Your sign-in codes will arrive here in this chat.",
        ].join("\n"),
      );
      return await present(await requireAccount(userId));
    },

    async update(
      userId: string,
      input: UpdateTaAccountRequest,
      meta: TaRequestMeta,
    ): Promise<TaAccount> {
      const row = await requireAccount(userId);

      if (input.mainUserId && input.mainUserId !== row.main_user_id) {
        const main = await requireMain(input.mainUserId, userId);
        await repository.updateTaAccount(database, userId, {
          mainUserId: main.id,
        });
        await repository.setLastCodeMessage(database, userId, null);
        // Codes go elsewhere now: whoever was signed in signs in again.
        await endSessions(userId);
        await audit(userId, "ta.relinked", meta, {
          from: row.main_user_id,
          to: main.id,
        });
        await tellMain(
          row.main_user_id,
          `Sign-in codes for ${row.email ?? "your TA account"} no longer come to this account.`,
        );
        await tellMain(
          main.id,
          `Sign-in codes for ${row.email ?? "a TA account"} now come to this chat.`,
        );
      }

      if (input.status && input.status !== row.status) {
        await repository.updateTaAccount(database, userId, {
          status: input.status,
        });
        if (input.status === "suspended") await endSessions(userId);
        await audit(
          userId,
          input.status === "suspended" ? "ta.suspended" : "ta.resumed",
          meta,
        );
      }

      const profile: { displayName?: string; avatarUrl?: string | null } = {};
      if (input.displayName && input.displayName !== row.display_name) {
        profile.displayName = input.displayName;
      }
      if (input.refreshFromMain) {
        const current = await requireAccount(userId);
        if (current.main_user_id && !current.main_is_deleted) {
          profile.displayName ??= current.main_display_name ?? undefined;
          profile.avatarUrl = current.main_avatar_data_url;
        }
      }
      if (
        profile.displayName !== undefined ||
        profile.avatarUrl !== undefined
      ) {
        await repository.setTaProfile(database, userId, profile);
        evictCachedUserSessions(userId);
        await audit(userId, "ta.updated", meta, {
          displayName: profile.displayName ?? null,
          picture: profile.avatarUrl !== undefined,
        });
      }

      return await present(await requireAccount(userId));
    },

    /**
     * Takes the TA account away: signed out, its roles gone, the account
     * closed. Its posts stay (with the TA badge); the learner is told.
     */
    async remove(userId: string, meta: TaRequestMeta): Promise<void> {
      const row = await requireAccount(userId);
      const roles = await repository.listTeamRoles(database, userId);
      await database.transaction().execute(async (trx) => {
        for (const role of roles) {
          await revokePlatformRole(trx, { userId, roleId: role.id });
        }
        await repository.deleteTaAccount(trx, userId);
        await repository.closeAccount(trx, userId);
      });
      // Before anything that can fail: the account and its roles are gone
      // already, and a cached sign-in would still have both.
      evictCachedUserSessions(userId);
      await endSessions(userId);
      await audit(userId, "ta.removed", meta, {
        mainUserId: row.main_user_id,
        email: row.email,
      });
      await tellMain(
        row.main_user_id,
        `The TA account ${row.email ?? ""} was removed. You can't sign in to it any more.`,
      );
    },

    /**
     * "Sign in as this TA": an admin checks what a TA account did by
     * signing in to it. For the next few minutes the account's codes go to
     * that admin's own notices chat, and its sign-in is logged as theirs.
     * Only plain TA accounts: one holding another role keeps its codes with
     * its learner, so nobody gains a role through this.
     */
    async requestAdminSignIn(
      userId: string,
      meta: TaRequestMeta,
    ): Promise<TaAdminSignInResponse> {
      const row = await requireAccount(userId);
      if (row.status !== "active" || !row.main_user_id || !row.email) {
        throw new AppError(
          409,
          "TA_SIGN_IN_UNAVAILABLE",
          "This TA account can't sign in right now. Resume or link it first.",
        );
      }
      const roles = await repository.listTeamRoles(database, userId);
      if (repository.holdsRoleBeyondTa(roles)) {
        throw new AppError(
          409,
          "TA_HAS_EXTRA_ROLES",
          "This account has more than the TA role, so only its learner can sign in to it.",
        );
      }
      await repository.insertAuditEvent(database, {
        subjectUserId: userId,
        actorUserId: meta.actorUserId,
        action: "sign_in.admin_requested",
        ipAddress: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
        details: { minutes: ADMIN_SIGN_IN_WINDOW_MINUTES },
      });
      return { email: row.email, minutes: ADMIN_SIGN_IN_WINDOW_MINUTES };
    },

    async activity(
      userId: string,
      query: TaActivityQuery,
    ): Promise<TaActivityResponse> {
      await requireAccount(userId);
      const rows = await repository.listAuditEvents(database, userId, {
        ...(query.before ? { before: new Date(query.before) } : {}),
        limit: query.limit,
      });
      return {
        events: rows.map((row) => ({
          id: row.id,
          action: row.action,
          actor: row.actor_id
            ? {
                userId: row.actor_id,
                username: row.actor_username ?? "",
                displayName: row.actor_display_name ?? "",
                email: row.actor_email,
                avatarUrl: row.actor_avatar_data_url,
              }
            : null,
          targetType: row.target_type,
          targetId: row.target_id,
          details:
            row.details &&
            typeof row.details === "object" &&
            !Array.isArray(row.details)
              ? (row.details as Record<string, unknown>)
              : {},
          ipAddress: row.ip_address,
          userAgent: row.user_agent,
          createdAt: row.created_at.toISOString(),
        })),
        nextBefore:
          rows.length === query.limit
            ? (rows.at(-1)?.created_at.toISOString() ?? null)
            : null,
      };
    },
  };
}

export type TaAccountsService = ReturnType<typeof createTaAccountsService>;
