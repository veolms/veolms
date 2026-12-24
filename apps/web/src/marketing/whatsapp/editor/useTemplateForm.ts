import type {
  WhatsAppTemplateDetail,
  WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { useRef, useState } from "react";

import { getApiError } from "../../../lib/api-error";
import { useAutosync, useDeviceDraft } from "../../../lib/autosync";
import {
  forgetKeptFiles,
  moveKeptFiles,
} from "../../../lib/autosync/keptFiles";
import {
  useCreateWhatsAppTemplate,
  useSubmitWhatsAppTemplate,
  useUpdateWhatsAppTemplate,
} from "../../../services/whatsapp-marketing";
import { useAuthStore } from "../../../store/auth.store";
import { templateSlots } from "./mediaSlots";
import {
  moveSavedNewTemplate,
  newTemplateEntityId,
  stampNewTemplateDraft,
  templateDraftKey,
  type TemplateFormValue,
} from "./newTemplateDraft";
import { blankDraft, isDraftShaped } from "./templateDraft";

const nameKey = (draft: WhatsAppTemplateDraft) =>
  `${draft.name} ${draft.language}`;

/** Why a name can't be used, by the server's code. */
const NAME_REFUSALS: Record<string, string | undefined> = {
  WHATSAPP_TEMPLATE_NAME_TAKEN:
    "Another template has this name in this language.",
  WHATSAPP_TEMPLATE_NAME_HELD:
    "This name was used by a deleted template. Choose another name.",
};

/**
 * The template being written. A draft saves by itself; one Meta already has
 * changes only when it is submitted.
 */
export function useTemplateForm(
  template: WhatsAppTemplateDetail | null,
  /** A new template is first saved once step 2 opens. */
  ready: boolean,
  /** A new template was saved and has its id. */
  onCreated?: (id: string) => void,
) {
  const userId = useAuthStore((state) => state.user?.id ?? null);
  // Before the autosync reads what is kept.
  useState(() => moveSavedNewTemplate(userId));
  const isDraft = !template || template.status === "draft";
  const create = useCreateWhatsAppTemplate();
  const update = useUpdateWhatsAppTemplate();
  const submit = useSubmitWhatsAppTemplate();
  const savedId = useRef<string | null>(template?.id ?? null);
  /** The name and language that can't be used, and why. */
  const taken = useRef<{ key: string; message: string } | null>(null);
  // What the server had on opening: its later copies never replace typing.
  const [serverDraft] = useState(() => template?.draft ?? blankDraft());

  /** Files still uploading that belong to this template. */
  const forgetFiles = () =>
    void forgetKeptFiles(templateSlots(savedId.current));

  function created(id: string) {
    savedId.current = id;
    void moveKeptFiles(templateSlots(null), templateSlots(id));
    stampNewTemplateDraft(userId, id);
    onCreated?.(id);
  }

  async function noticeTaken<T>(
    draft: WhatsAppTemplateDraft,
    work: () => Promise<T>,
  ): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const { code } = getApiError(error);
      const message = code ? NAME_REFUSALS[code] : undefined;
      if (message) taken.current = { key: nameKey(draft), message };
      throw error;
    }
  }

  const autosync = useAutosync<TemplateFormValue, string>({
    key: templateDraftKey(template?.id ?? newTemplateEntityId(userId)),
    initialValue: { id: template?.id ?? null, draft: serverDraft },
    enabled: isDraft,
    debounceMs: 1_200,
    maxWaitMs: 30_000,
    validate: ({ id }) => ready || Boolean(id ?? savedId.current),
    sync: async ({ id, draft }) => {
      const known = id ?? savedId.current;
      const saved = await noticeTaken(draft, () =>
        known
          ? update.mutateAsync({ id: known, draft })
          : create.mutateAsync(draft),
      );
      if (!known) created(saved.id);
      return saved.id;
    },
    onSynced: (id, submitted) => ({ id, draft: submitted.draft }),
  });

  /** Changes to one Meta has: kept here until they are submitted. */
  const [base] = useState(() => JSON.stringify(serverDraft));
  const edits = useDeviceDraft({
    key: {
      entity: "whatsapp-template",
      entityId: template?.id ?? "new",
      scope: "edit",
    },
    initialValue: { draft: serverDraft, base },
    enabled: !isDraft,
    // The same words as the server's copy are no change.
    isEqual: (left, right) =>
      JSON.stringify(left.draft) === JSON.stringify(right.draft),
    accept: (kept) =>
      typeof kept?.base === "string" && isDraftShaped(kept.draft),
  });
  /** What was sent: kept on screen once the template stops being a draft. */
  const [sent, setSent] = useState<WhatsAppTemplateDraft | null>(null);
  const draft = isDraft ? autosync.value.draft : (sent ?? edits.value.draft);

  function setDraft(next: WhatsAppTemplateDraft) {
    if (isDraft) {
      // The id goes with the typing, so a reload finds its template.
      autosync.update((current) => ({
        id: current.id ?? savedId.current,
        draft: next,
      }));
    } else {
      setSent(null);
      edits.setValue((current) => ({ ...current, draft: next }));
    }
  }

  /** Saves what is left, then sends the template to Meta. */
  async function send() {
    // Kept on screen if Meta refuses and the template stops being a draft.
    setSent(draft);
    let id = template?.id ?? null;
    if (isDraft) {
      await autosync.flush();
      id = autosync.value.id ?? savedId.current;
    }
    if (!id) {
      id = (await create.mutateAsync(draft)).id;
      created(id);
    }
    const known = id;
    const saved = await noticeTaken(draft, () =>
      submit.mutateAsync({ id: known, draft }),
    );
    edits.forget();
    forgetFiles();
    return saved;
  }

  /** Goes back to the server's copy, for "Start over" and "Discard". */
  function forgetEdits() {
    forgetFiles();
    setSent(null);
    edits.startOver();
  }

  function discard() {
    forgetFiles();
    autosync.discard();
  }

  return {
    draft,
    setDraft,
    isDraft,
    status: autosync.status,
    error: autosync.error,
    flush: autosync.flush,
    send,
    forgetEdits,
    /** Unsubmitted changes are kept on this device. */
    hasKeptEdits: edits.isKept,
    /** Those changes were put back on opening. */
    restoredEdits: edits.restored,
    /** The server's copy moved on since they were made. */
    changedSince: edits.value.base !== base,
    isSending: submit.isPending || create.isPending,
    /** Forgets what was typed, for "Discard". */
    discard,
    isSaved: savedId.current !== null,
    /** Why the name can't be used, or null. */
    nameRefusal: () =>
      taken.current?.key === nameKey(draft) ? taken.current.message : null,
    /** The draft's id once it has one, also right after a save. */
    savedId: () => savedId.current,
    /** Where this template's files still uploading are kept. */
    fileSlots: templateSlots(savedId.current),
  };
}
