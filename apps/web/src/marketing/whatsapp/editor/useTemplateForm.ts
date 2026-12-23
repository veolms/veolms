import type {
  WhatsAppTemplateDetail,
  WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { useRef, useState } from "react";

import { useAutosync } from "../../../lib/autosync";
import {
  useCreateWhatsAppTemplate,
  useSubmitWhatsAppTemplate,
  useUpdateWhatsAppTemplate,
} from "../../../services/whatsapp-marketing";
import { blankDraft } from "./templateDraft";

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
  // What the server had on opening: its later copies never replace typing.
  const [serverDraft] = useState(() => template?.draft ?? blankDraft());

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
      const saved = known
        ? await update.mutateAsync({ id: known, draft })
        : await create.mutateAsync(draft);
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
    return submit.mutateAsync({ id, draft });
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
    /** The draft's id once it has one, also right after a save. */
    savedId: () => savedId.current,
  };
}
