import {
  VEO_AGENT_FEATURES,
  type VeoAgentFeatureId,
  type VeoAgentFeatureMode,
  type VeoAgentFeaturesResponse,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { httpError } from "../../lib/errors.ts";

/** What a part does for one person: works, is only noted, or nothing. */
export type FeatureUse = "on" | "trial" | "off";
export type FeatureUses = Record<VeoAgentFeatureId, FeatureUse>;

const useOf = (
  mode: VeoAgentFeatureMode | undefined,
  isTeam: boolean,
): FeatureUse => {
  if (mode === "trial") return "trial";
  return mode === "all" || (mode === "team" && isTeam) ? "on" : "off";
};

/** The switches of the agent's AI parts. What was never switched on is off. */
export function createVeoAgentFeatures(database: Kysely<Database>) {
  async function modes() {
    const rows = await database
      .selectFrom("veo_agent_features")
      .select(["feature", "mode"])
      .execute();
    return new Map(rows.map((row) => [row.feature, row.mode]));
  }

  async function list(): Promise<VeoAgentFeaturesResponse> {
    const set = await modes();
    return {
      features: VEO_AGENT_FEATURES.map((id) => ({
        id,
        mode: set.get(id) ?? "off",
      })),
    };
  }

  return {
    list,

    async set(
      userId: string,
      feature: VeoAgentFeatureId,
      mode: VeoAgentFeatureMode,
    ): Promise<VeoAgentFeaturesResponse> {
      // Asked for with a button by the team: nothing to try out, and never
      // a learner's.
      if (feature === "draft_replies" && mode !== "off" && mode !== "team") {
        throw httpError(
          400,
          "VEO_AGENT_MODE_INVALID",
          "Draft replies are for the team only.",
        );
      }
      const values = { mode, updated_by: userId, updated_at: new Date() };
      await database
        .insertInto("veo_agent_features")
        .values({ feature, ...values })
        .onConflict((conflict) =>
          conflict.column("feature").doUpdateSet(values),
        )
        .execute();
      return await list();
    },

    async usesFor(isTeam: boolean): Promise<FeatureUses> {
      const set = await modes();
      return Object.fromEntries(
        VEO_AGENT_FEATURES.map((id) => [id, useOf(set.get(id), isTeam)]),
      ) as FeatureUses;
    },
  };
}

export type VeoAgentFeatures = ReturnType<typeof createVeoAgentFeatures>;
