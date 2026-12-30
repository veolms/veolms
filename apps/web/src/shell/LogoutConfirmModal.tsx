import { useEffect, useState, type ReactNode } from "react";
import { SignOutIcon as SignOut } from "@phosphor-icons/react/SignOut";
import { countOutgoing } from "../lib/chatOutboxDb";
import { countActions } from "../lib/waitingActionsDb";
import { useAuthStore } from "../store/auth.store";
import { ConfirmActionModal } from "./ConfirmActionModal";

/** What signing out would delete: things done here the server does not have. */
function useUnsent(isOpen: boolean): number {
  const userId = useAuthStore((state) => state.user?.id);
  const [unsent, setUnsent] = useState(0);
  useEffect(() => {
    if (!isOpen || !userId) return undefined;
    let closed = false;
    void Promise.all([countActions(userId), countOutgoing(userId)]).then(
      ([actions, messages]) => {
        if (!closed) setUnsent(actions + messages);
      },
    );
    return () => {
      closed = true;
    };
  }, [isOpen, userId]);
  return unsent;
}

const LOGOUT_DESCRIPTION =
  "You'll need to sign in again to get back to your courses.";

export interface LogoutConfirmModalProps {
  isOpen: boolean;
  isPending?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  /** Shown under the description, e.g. why signing out is on hold. */
  notice?: ReactNode;
}

export function LogoutConfirmModal({
  isOpen,
  isPending = false,
  onClose,
  onConfirm,
  notice,
}: LogoutConfirmModalProps) {
  const unsent = useUnsent(isOpen);
  return (
    <ConfirmActionModal
      id="logout-modal"
      isOpen={isOpen}
      isPending={isPending}
      onClose={onClose}
      onConfirm={onConfirm}
      icon={SignOut}
      iconWeight="regular"
      appearance="loginCard"
      closeOnConfirm
      title="Sign out?"
      description={
        notice || unsent > 0 ? (
          <>
            <span>{LOGOUT_DESCRIPTION}</span>
            {unsent > 0 ? (
              <strong className="mt-2 block text-(--danger)">
                {unsent === 1
                  ? "1 thing you did here is not sent yet. If you sign out now, it is deleted."
                  : `${unsent} things you did here are not sent yet. If you sign out now, they are deleted.`}
              </strong>
            ) : null}
            {notice}
          </>
        ) : (
          LOGOUT_DESCRIPTION
        )
      }
      cancelLabel="Cancel"
      confirmLabel={unsent > 0 ? "Sign out and delete" : "Sign out"}
      pendingLabel="Signing out…"
    />
  );
}
