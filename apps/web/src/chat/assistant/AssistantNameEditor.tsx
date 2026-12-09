import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { ASSISTANT_LIMITS } from "@veolms/contracts";
import { useState } from "react";

import { getApiError } from "../../lib/api-error";
import { useRenameAssistant } from "../../services/assistant";

/**
 * "Rename" under the assistant's name in its chat details (admins): the
 * name everyone sees in chats, notifications and search.
 */
export function AssistantNameEditor({
  name,
  onToast,
}: {
  name: string;
  onToast: (message: string) => void;
}) {
  const rename = useRenameAssistant();
  const [draft, setDraft] = useState<string | null>(null);

  if (draft === null) {
    return (
      <button
        type="button"
        onClick={() => setDraft(name)}
        className="mt-1.5 inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[0.78rem] font-medium text-(--accent-ink) hover:underline"
      >
        <PencilSimple size={12} aria-hidden="true" />
        Rename
      </button>
    );
  }

  const next = draft.trim();
  const submit = () => {
    if (!next || next === name) return;
    rename.mutate(next, {
      onSuccess: (saved) => {
        setDraft(null);
        onToast(`Renamed to ${saved.name}`);
      },
      onError: (error) => onToast(getApiError(error).message),
    });
  };

  return (
    <form
      className="mt-2 flex w-full max-w-72 flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <input
        autoFocus
        type="text"
        value={draft}
        maxLength={ASSISTANT_LIMITS.profileNameChars}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          // Escape leaves the field, not the panel.
          if (event.key === "Escape") {
            event.stopPropagation();
            setDraft(null);
          }
        }}
        aria-label="Assistant name"
        className="h-9 w-full min-w-0 rounded-lg border border-solid border-(--chat-line) bg-transparent px-3 text-[0.84rem] text-(--text) placeholder-(--muted) outline-none focus:border-(--accent)"
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => setDraft(null)}
          className="cursor-pointer rounded-lg border-0 bg-transparent px-3 py-1.5 text-[0.78rem] font-medium text-(--muted) hover:bg-(--chat-hover)"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={rename.isPending || !next || next === name}
          className="cursor-pointer rounded-lg border-0 bg-(--accent) px-3 py-1.5 text-[0.78rem] font-semibold text-(--on-accent) hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-50"
        >
          {rename.isPending ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
