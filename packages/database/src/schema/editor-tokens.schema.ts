import type { Generated } from "kysely";

/** Editor (VS Code) sign-in tables (migration 20261215100000-editor-tokens). */

/** One long-lived token an editor extension signs in with. Only its hash is stored. */
export interface EditorTokenTable {
  id: Generated<string>;
  user_id: string;
  token_hash: string;
  label: string;
  created_at: Generated<Date>;
  last_used_at: Date | null;
  revoked_at: Date | null;
}

/** A short single-use code handed from the website to the editor. Hash only. */
export interface EditorEmbedCodeTable {
  code_hash: string;
  user_id: string;
  expires_at: Date;
  used_at: Date | null;
}
