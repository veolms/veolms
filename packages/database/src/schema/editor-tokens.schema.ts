import type { Generated } from "kysely";

/** Editor (VS Code) sign-in tables (migration 20261215100000-editor-tokens). */

/** One long-lived token an editor extension signs in with. Only its hash is stored. */
export interface EditorTokenTable {
  id: Generated<string>;
  user_id: string;
  token_hash: string;
  label: string;
  /** The login that made it had actually passed a second factor. */
  mfa_verified: boolean;
  created_at: Generated<Date>;
  expires_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
}

/**
 * A short single-use code. `handoff`: from the website to the editor, to be
 * swapped for a token. `embed`: made by an editor token (`token_id`) to sign
 * in a page shown inside the editor. Hash only.
 */
export interface EditorEmbedCodeTable {
  code_hash: string;
  user_id: string;
  purpose: "handoff" | "embed";
  mfa_verified: boolean;
  token_id: string | null;
  expires_at: Date;
  used_at: Date | null;
}
