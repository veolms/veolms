import type { Generated } from "kysely";

export interface SelfHostStorageSettingsTable {
  id: Generated<boolean>;
  provider: string;
  endpoint: string | null;
  region: string;
  bucket: string;
  access_key_id: string;
  secret_access_key_encrypted: string;
  force_path_style: Generated<boolean>;
  mediaconvert_endpoint: string | null;
  updated_at: Generated<Date>;
}
