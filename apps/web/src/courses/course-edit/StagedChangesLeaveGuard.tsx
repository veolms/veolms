import { useEffect, useId, useRef } from "react";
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
 *
 * The question is not modal: the page stays usable, and a Save or Undo
 * there answers it. So it has no `aria-modal`; instead focus moves to
 * "Stay" when it shows, Escape answers "Stay", and "Stay" puts focus back
 * where it was. It sits in the page's bottom dock, under the Undo message
 * when both show.
 */
export function StagedChangesLeaveGuard({ waiting }: { waiting: number }) {
  useBeforeUnloadWarning(waiting > 0);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      waiting > 0 &&
      editorBase(currentLocation.pathname) !==
        editorBase(nextLocation.pathname),
  );
  const blocked = blocker.state === "blocked";
  const textId = useId();
  const stayRef = useRef<HTMLButtonElement | null>(null);
  // Where focus was when the question showed (the link that was used).
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // A Save or Undo while the question is open answers it.
  useEffect(() => {
    if (blocked && waiting === 0) blocker.proceed();
  }, [blocker, blocked, waiting]);

  // Keyboard and screen-reader users land on the question.
  useEffect(() => {
    if (!blocked) return;
    const active = document.activeElement;
    returnFocusRef.current = active instanceof HTMLElement ? active : null;
    stayRef.current?.focus();
  }, [blocked]);

  if (!blocked) return null;

  const stay = () => {
    blocker.reset();
    const back = returnFocusRef.current;
    returnFocusRef.current = null;
    if (back?.isConnected) requestAnimationFrame(() => back.focus());
  };

  return (
    <div
      role="alertdialog"
      aria-label="Leave without saving?"
      aria-describedby={textId}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        stay();
      }}
      className="pointer-events-auto mt-2 flex w-full max-w-xl flex-wrap items-center justify-between gap-3 rounded-xl border border-[color-mix(in_srgb,var(--status-changes)_40%,transparent)] bg-(--surface) px-4 py-3 text-[calc(0.86rem*var(--le-scale,1))] text-(--text) shadow-(--card-shadow)"
    >
      <span id={textId} className="min-w-0 flex-1 basis-60">
        {waiting === 1
          ? "A price or access change is still waiting for its Save. Leave without saving it?"
          : "Price and access changes are still waiting for their Save. Leave without saving them?"}
      </span>
      <span className="flex shrink-0 gap-2">
        <Button
          ref={stayRef}
          variant="quiet"
          onClick={stay}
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
