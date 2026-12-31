import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { useEffect, useMemo, useState } from "react";

import { Button } from "../components/Button";
import { followDownloads } from "../services/quizzes/kept-quizzes";
import {
  discardAction,
  resumeWaitingActions,
  retryAction,
  useWaitingActions,
} from "../services/waitingActions";
import { ToastNotification } from "../ToastNotification";
import { ConfirmActionModal } from "./ConfirmActionModal";

/**
 * Sends what waited on this device from an earlier visit, and tells the
 * learner about something they wrote that the server would not take (its
 * discussion is gone, say). Their words are theirs to copy, send again or
 * delete: they are never dropped in silence.
 */
export default function NotSentNotice({ userId }: { userId: string }) {
  const actions = useWaitingActions();
  const refused = useMemo(
    () => actions.filter((action) => action.refused && action.written),
    [actions],
  );
  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    void resumeWaitingActions();
    return followDownloads();
  }, [userId]);

  const first = refused[0];
  const toast = useMemo(
    () =>
      refused.length > 0
        ? {
            message:
              refused.length === 1
                ? `Your ${refused[0]!.written!.kind} could not be sent.`
                : `${refused.length} things you wrote could not be sent.`,
            type: "error" as const,
            action: { label: "Show", onClick: () => setIsOpen(true) },
          }
        : null,
    [refused],
  );
  if (!first) return null;
  const { kind, text } = first.written!;

  return (
    <>
      {isOpen ? null : <ToastNotification message={toast} />}
      <ConfirmActionModal
        id="not-sent-modal"
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        onConfirm={() => {
          setIsOpen(false);
          retryAction(first.id);
        }}
        icon={WarningCircle}
        title={`Your ${kind} could not be sent`}
        description={
          <span className="flex flex-col gap-3 text-left">
            <span>{first.refused}</span>
            <span className="max-h-40 overflow-y-auto rounded-lg bg-(--hover) p-3 whitespace-pre-wrap text-(--text)">
              {text}
            </span>
            <span className="flex gap-2">
              <Button
                variant="quiet"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(text)
                    .then(() => setCopied(first.id))
                }
              >
                {copied === first.id ? "Copied" : "Copy text"}
              </Button>
              <Button
                variant="danger"
                onClick={() => void discardAction(first.id)}
              >
                Delete it
              </Button>
            </span>
          </span>
        }
        cancelLabel="Keep for later"
        confirmLabel="Try again"
        pendingLabel="Sending…"
      />
    </>
  );
}
