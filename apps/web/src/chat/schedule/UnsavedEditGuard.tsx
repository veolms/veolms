import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { useEffect, useRef, useState, type RefObject } from "react";

import { LeaveGuard } from "../../editing/LeaveGuard";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";

/** Asks, then does what was asked for; null while nothing would be lost. */
export type AskBeforeLeaving = ((then: () => void) => void) | null;

const question = {
  title: "Leave without saving?",
  description:
    "Your changes to this message are not saved yet. If you leave, they are lost.",
};

/**
 * Asks before changes to a message that waits are lost, in the same words
 * for every way out: `askRef` for those inside the chat page (back to the
 * list, Escape, another panel), LeaveGuard for another chat or page and for
 * closing the tab.
 */
export function UnsavedEditGuard({
  unsaved,
  askRef,
}: {
  unsaved: boolean;
  askRef: RefObject<AskBeforeLeaving>;
}) {
  const [asking, setAsking] = useState(false);
  const thenRef = useRef<() => void>(undefined);
  useEffect(() => {
    if (!unsaved) return undefined;
    askRef.current = (then) => {
      thenRef.current = then;
      setAsking(true);
    };
    return () => {
      askRef.current = null;
    };
  }, [unsaved, askRef]);
  return (
    <>
      <LeaveGuard
        id="scheduled-edit-leave"
        active={unsaved}
        // To a message of the same chat: this panel stays open.
        allows={({ currentLocation, nextLocation }) =>
          currentLocation.pathname === nextLocation.pathname
        }
        {...question}
      />
      <ConfirmActionModal
        id="scheduled-edit-unsaved"
        isOpen={asking}
        onClose={() => setAsking(false)}
        onConfirm={() => thenRef.current?.()}
        closeOnConfirm
        icon={WarningCircle}
        {...question}
        cancelLabel="Stay"
        confirmLabel="Leave"
        pendingLabel="Leave"
        tone="danger"
        emphasis="cancel"
        overlayClassName="z-250"
      />
    </>
  );
}
