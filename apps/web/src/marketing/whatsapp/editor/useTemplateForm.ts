import type {
  WhatsAppTemplateDetail,
  WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { useRef, useState } from "react";

import { getApiError } from "../../../lib/api-error";
import { useAutosync } from "../../../lib/autosync";
import {
  useCreateWhatsAppTemplate,
  useSubmitWhatsAppTemplate,
  useUpdateWhatsAppTemplate,
} from "../../../services/whatsapp-marketing";
import { blankDraft } from "./templateDraft";

const nameKey = (draft: WhatsAppTemplateDraft) =>
  `${draft.name} ${draft.language}`;

/** Why a name can't be used, by the server's code. */
const NAME_REFUSALS: Record<string, string | undefined> = {
  WHATSAPP_TEMPLATE_NAME_TAKEN:
    "Another template has this name in this language.",
  WHATSAPP_TEMPLATE_NAME_HELD:
    "This name was used by a deleted template. Choose another name.",
};

interface FormValue {
  /** Null until a new template is first saved. */
  id: string | null;
  draft: WhatsAppTemplateDraft;
}

/**
 * The template being written. A draft saves by itself; one Meta already has
 * changes only when it is submitted.
 */
export function useTemplateForm(
  template: WhatsAppTemplateDetail | null,
  /** A new template is first saved once step 2 opens. */
  ready: boolean,
) {
  const isDraft = !template || template.status === "draft";
  const create = useCreateWhatsAppTemplate();
  const update = useUpdateWhatsAppTemplate();
  const submit = useSubmitWhatsAppTemplate();
  const savedId = useRef<string | null>(template?.id ?? null);
  /** The name and language that can't be used, and why. */
  const taken = useRef<{ key: string; message: string } | null>(null);
  // What the server had on opening: its later copies never replace typing.
  const [serverDraft] = useState(() => template?.draft ?? blankDraft());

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

  const autosync = useAutosync<FormValue, string>({
    key: {
      entity: "whatsapp-template",
      entityId: template?.id ?? "new",
      scope: "editor",
    },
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
      savedId.current = saved.id;
      return saved.id;
    },
    onSynced: (id, submitted) => ({ id, draft: submitted.draft }),
  });

  const [local, setLocal] = useState(serverDraft);
  const draft = isDraft ? autosync.value.draft : local;

  function setDraft(next: WhatsAppTemplateDraft) {
    if (isDraft) autosync.update((current) => ({ ...current, draft: next }));
    else setLocal(next);
  }

  /** Saves what is left, then sends the template to Meta. */
  async function send() {
    // Kept on screen if Meta refuses and the template stops being a draft.
    setLocal(draft);
    let id = template?.id ?? null;
    if (isDraft) {
      await autosync.flush();
      id = autosync.value.id ?? savedId.current;
    }
    if (!id) {
      id = (await create.mutateAsync(draft)).id;
      savedId.current = id;
    }
    const known = id;
    return noticeTaken(draft, () => submit.mutateAsync({ id: known, draft }));
  }

  return {
    draft,
    setDraft,
    isDraft,
    status: autosync.status,
    error: autosync.error,
    flush: autosync.flush,
    send,
    isSending: submit.isPending || create.isPending,
    /** Forgets what was typed, for "Discard". */
    discard: autosync.discard,
    isSaved: savedId.current !== null,
    /** Why the name can't be used, or null. */
    nameRefusal: () =>
      taken.current?.key === nameKey(draft) ? taken.current.message : null,
    /** The draft's id once it has one, also right after a save. */
    savedId: () => savedId.current,
  };
}
