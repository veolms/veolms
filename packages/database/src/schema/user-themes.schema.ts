import type { Generated } from "kysely";

/** A custom theme's visibility. The Phase 1 API only creates private ones. */
export type UserThemeVisibility = "private" | "public";

/**
 * A learner's saved custom theme. One row per theme, owned by the learner
 * who created it. `document` is a `themeDocumentSchema` from
 * `@veolms/contracts`; `name` and `schema_version` mirror it so the list and
 * uniqueness rules do not have to open the JSON.
 */
export interface UserThemeTable {
  id: Generated<string>;
  owner_id: string;
  name: string;
  document: unknown;
  schema_version: number;
  visibility: Generated<UserThemeVisibility>;
  revision: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}
