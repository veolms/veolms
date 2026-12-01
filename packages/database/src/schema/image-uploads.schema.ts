import type { Generated } from "kysely";

export type ImageUploadKind = "logo" | "marketing";

/** An image upload whose address was handed out (see its migration). */
export interface ImageUploadTable {
  id: string;
  kind: ImageUploadKind;
  content_type: string;
  created_at: Generated<Date>;
  completed_at: Date | null;
}
