import type { Database } from "@veolms/database";
import {
  gamificationPointsRulesSchema,
  type GamificationPointsRules,
} from "@veolms/contracts";
import type { Kysely, Transaction } from "kysely";

import { AppError } from "../../../lib/errors.ts";
import * as repository from "./points.repository.ts";
import type {
  ActivateRuleVersionResult,
  CreateRuleVersionResult,
  RuleVersionRow,
} from "./points.repository.ts";

/**
 * Reads and manages versioned points rules. Business rules never live in
 * services: they live in a versioned row, and every award records which
 * version it used.
 */
export function createPointsRulesService({
  database,
}: {
  database: Kysely<Database>;
}) {
  function parseRules(version: RuleVersionRow): GamificationPointsRules {
    const parsed = gamificationPointsRulesSchema.safeParse(version.rules);
    if (!parsed.success) {
      throw new AppError(
        500,
        "GAMIFICATION_RULES_INVALID",
        `Points rule version ${version.version} is not valid.`,
      );
    }
    return parsed.data;
  }

  function present(version: RuleVersionRow) {
    return {
      id: version.id,
      version: version.version,
      status: version.status,
      rules: parseRules(version),
      effectiveFrom: version.effectiveFrom,
      effectiveTo: version.effectiveTo,
      createdAt: version.createdAt,
    };
  }

  async function listVersions() {
    const versions = await repository.listRuleVersions(database);
    return versions.map(present);
  }

  async function getActive() {
    const version = await repository.findActiveRuleVersion(database);
    return version ? present(version) : null;
  }

  async function getForDate(activityDate: string) {
    const version = await repository.findActiveRuleVersionForDate(
      database,
      activityDate,
    );
    return version ? present(version) : null;
  }

  function resultError(
    result: CreateRuleVersionResult | ActivateRuleVersionResult,
  ): AppError {
    switch (result.kind) {
      case "effective_range_inverted":
        return new AppError(
          409,
          "RULE_VERSION_INVERTED",
          "The version's effectiveFrom is before the active version's start.",
        );
      case "effective_from_in_future":
        return new AppError(
          400,
          "RULE_EFFECTIVE_FROM_IN_FUTURE",
          "The version's effectiveFrom is in the future.",
        );
      case "not_found":
        return new AppError(
          404,
          "RULE_VERSION_NOT_FOUND",
          "That rule version does not exist.",
        );
      case "already_retired":
        return new AppError(
          409,
          "RULE_VERSION_ALREADY_RETIRED",
          "That rule version is retired.",
        );
      default: {
        // "created" and "activated" carry a version; callers only call this
        // for the failure kinds.
        throw new Error("Unexpected rule version result");
      }
    }
  }

  /**
   * `executor` joins an already-open transaction (for example the one that
   * also writes the audit row); without it a transaction is opened here.
   */
  async function createVersion(
    options: {
      rules: GamificationPointsRules;
      effectiveFrom: Date;
      activate: boolean;
      createdBy: string | null;
    },
    executor?: Transaction<Database>,
  ) {
    const result = executor
      ? await repository.createRuleVersion(executor, options)
      : await database
          .transaction()
          .execute((transaction) =>
            repository.createRuleVersion(transaction, options),
          );
    if (result.kind !== "created") throw resultError(result);
    return present(result.version);
  }

  async function activateVersion(
    options: {
      id: string;
      effectiveFrom: Date;
      actorId: string | null;
    },
    executor?: Transaction<Database>,
  ) {
    const result = executor
      ? await repository.activateRuleVersion(executor, options)
      : await database
          .transaction()
          .execute((transaction) =>
            repository.activateRuleVersion(transaction, options),
          );
    if (result.kind !== "activated") throw resultError(result);
    return present(result.version);
  }

  return {
    listVersions,
    getActive,
    getForDate,
    createVersion,
    activateVersion,
  };
}

export type PointsRulesService = ReturnType<typeof createPointsRulesService>;
