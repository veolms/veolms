import type { Database } from "@veolms/database";
import {
  gamificationPointsRulesSchema,
  type GamificationPointsRules,
} from "@veolms/contracts";
import type { Kysely } from "kysely";

import { AppError } from "../../../lib/errors.ts";
import * as repository from "./points.repository.ts";
import type { RuleVersionRow } from "./points.repository.ts";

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

  async function createVersion(options: {
    rules: GamificationPointsRules;
    effectiveFrom: Date;
    activate: boolean;
    createdBy: string | null;
  }) {
    const version = await database
      .transaction()
      .execute((transaction) =>
        repository.createRuleVersion(transaction, options),
      );
    return present(version);
  }

  async function activateVersion(options: {
    id: string;
    effectiveFrom: Date;
    actorId: string | null;
  }) {
    const version = await database
      .transaction()
      .execute((transaction) =>
        repository.activateRuleVersion(transaction, options),
      );
    return present(version);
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
