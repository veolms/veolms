import { useEffect } from "react";
import { useBlocker } from "react-router";
import { Button } from "../../components/Button";
import { useBeforeUnloadWarning } from "../../hooks/useBeforeUnloadWarning";

/** The course editor's own addresses: /courses/:id/edit/… or /courses/create/…. */
function editorBase(pathname: string): string {
  const match = /^\/courses\/(?:create|[^/]+\/edit)/u.exec(pathname);
  return match ? match[0] : pathname;
}

/**
 * Leaving the course editor (an in-app link, or closing or reloading the
 * tab) while a money change waits for its Save asks first. Moving between
 * the editor's own parts does not.
 */
export function StagedChangesLeaveGuard({ waiting }: { waiting: number }) {
  useBeforeUnloadWarning(waiting > 0);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      waiting > 0 &&
      editorBase(currentLocation.pathname) !==
        editorBase(nextLocation.pathname),
  );
  // A Save or Undo while the question is open answers it.
  useEffect(() => {
    if (blocker.state === "blocked" && waiting === 0) blocker.proceed();
  }, [blocker, waiting]);

  if (blocker.state !== "blocked") return null;
  return (
    <div
      role="alertdialog"
      aria-label="Leave without saving?"
      className="fixed inset-x-3 bottom-4 z-50 mx-auto flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-xl border border-[color-mix(in_srgb,var(--status-changes)_40%,transparent)] bg-(--surface) px-4 py-3 text-[0.86rem] text-(--text) shadow-(--card-shadow)"
    >
      <span className="min-w-0 flex-1 basis-60">
        {waiting === 1
          ? "A price or access change is still waiting for its Save. Leave without saving it?"
          : "Price and access changes are still waiting for their Save. Leave without saving them?"}
      </span>
      <span className="flex shrink-0 gap-2">
        <Button
          variant="quiet"
          onClick={() => blocker.reset()}
          className="max-sm:h-11"
        >
          Stay
        </Button>
        <Button
          variant="danger"
          onClick={() => blocker.proceed()}
          className="max-sm:h-11"
        >
          Leave without saving
        </Button>
      </span>
    </div>
  );
}
