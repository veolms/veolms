import type { ColumnType, Generated } from "kysely";

/** Who deactivated an account, while it is deactivated. */
export interface AccountDeactivationTable {
  user_id: string;
  deactivated_by: string | null;
  reason: string | null;
  created_at: Generated<Date>;
}

/** Files of a deleted account, still to be removed from storage. */
export interface AccountDeletionFileTable {
  id: Generated<string>;
  /** An object's key, or with `is_prefix` the start of several. */
  storage_key: string;
  is_prefix: Generated<boolean>;
  attempt_count: Generated<number>;
  next_attempt_at: ColumnType<Date, Date | undefined, Date>;
  last_error: string | null;
  created_at: Generated<Date>;
}
