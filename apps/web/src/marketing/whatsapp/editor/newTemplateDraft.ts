import type { WhatsAppTemplateDraft } from "@veolms/contracts";

import {
  readAutosyncDraftSync,
  removeAutosyncDraft,
  saveAutosyncDraft,
  type AutosyncKey,
} from "../../../lib/autosync";

export interface TemplateFormValue {
  /** Null until a new template is first saved. */
  id: string | null;
  draft: WhatsAppTemplateDraft;
}

export const templateDraftKey = (entityId: string): AutosyncKey => ({
  entity: "whatsapp-template",
  entityId,
  scope: "editor",
});

/** Where a template with no id yet is kept: one per account. */
export const newTemplateEntityId = (userId: string | null) =>
  `new-${userId ?? "unknown"}`;

/** Writes the new template's id into its kept copy, for a reload. */
export function stampNewTemplateDraft(userId: string | null, id: string) {
  const key = templateDraftKey(newTemplateEntityId(userId));
  const kept = readAutosyncDraftSync<TemplateFormValue>(key)?.value;
  if (kept && !kept.id) saveAutosyncDraft(key, { ...kept, id });
}

/**
 * Typing not yet saved to a template that was new, moved to that template's
 * own place: its editor picks it up there, and "Create template" is empty.
 */
export function moveSavedNewTemplate(userId: string | null) {
  const from = templateDraftKey(newTemplateEntityId(userId));
  const kept = readAutosyncDraftSync<TemplateFormValue>(from);
  if (!kept?.value?.id) return;
  const to = templateDraftKey(kept.value.id);
  const own = readAutosyncDraftSync(to);
  if (!own || own.updatedAt < kept.updatedAt) {
    saveAutosyncDraft(to, kept.value);
  }
  removeAutosyncDraft(from);
}
