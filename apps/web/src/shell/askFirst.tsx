import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";

import { authStore, useAuthStore } from "../store/auth.store";
import { ConfirmActionModal } from "./ConfirmActionModal";

export interface Question {
  title: string;
  /** What happens, and whether it can be taken back. */
  description: ReactNode;
  /** The action itself, as its button named it: "Delete", "Block". */
  confirmLabel: string;
  /** "Cancel" when left out. */
  cancelLabel?: string;
}

let asked: (Question & { onConfirm: () => void }) | null = null;
const listeners = new Set<() => void>();
const show = (next: typeof asked) => {
  asked = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * Asks before something that cannot simply be undone, then does it. For a
 * button or menu item that has no dialog of its own: the menu may be gone by
 * the time the person answers.
 */
export function askFirst(question: Question, onConfirm: () => void) {
  const asker = authStore.getState().user?.id;
  show({
    ...question,
    // It runs a moment after the answer, once the pop-up's Back entry is gone:
    // never for an account signed in meanwhile.
    onConfirm: () => {
      if (authStore.getState().user?.id === asker) onConfirm();
    },
  });
}

/** Asks before words that were not saved are dropped. */
export function askToDiscard(discard: () => void) {
  askFirst(
    {
      title: "Discard your unsaved changes?",
      description: "They can't be brought back.",
      confirmLabel: "Discard",
    },
    discard,
  );
}

/** Draws the question. Once, in the shell. */
export function AskFirstHost() {
  const question = useSyncExternalStore(
    subscribe,
    () => asked,
    () => null,
  );
  // Asked of one account, so never answered as another: signing in as someone
  // else in another tab takes the question away.
  const accountId = useAuthStore((state) => state.user?.id);
  useEffect(() => () => show(null), [accountId]);
  if (!question) return null;
  return (
    <ConfirmActionModal
      id="ask-first"
      isOpen
      onClose={() => show(null)}
      onConfirm={question.onConfirm}
      closeOnConfirm
      icon={WarningCircle}
      tone="danger"
      title={question.title}
      description={question.description}
      cancelLabel={question.cancelLabel ?? "Cancel"}
      confirmLabel={question.confirmLabel}
      pendingLabel={question.confirmLabel}
      // Also asked on a page over the whole screen, such as coding practice (z 1200).
      overlayClassName="z-[1300]"
    />
  );
}
