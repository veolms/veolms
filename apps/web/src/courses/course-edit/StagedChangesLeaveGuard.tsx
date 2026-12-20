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
 * The editor page an address belongs to: the Edit lesson page is its own
 * page; every other /courses/:id/edit/… address is the course editor.
 */
export function editorPage(pathname: string): string {
  const lesson = /^\/courses\/[^/]+\/edit\/lessons\/[^/]+/u.exec(pathname);
  if (lesson) return lesson[0];
  return editorBase(pathname);
}

/**
 * Leaving the course editor (an in-app link, or closing or reloading the
 * tab) while a money change waits for its Save, or while a video uploads,
 * asks first. (A router keeps only one blocker, the last one set, so the
 * upload question lives here too.) Moving between
 * the editor's own parts does not.
 *
 * The question is not modal: the page stays usable, and a Save or Undo
 * there answers it. So it has no `aria-modal`; instead focus moves to
 * "Stay" when it shows, Escape answers "Stay", and "Stay" puts focus back
 * where it was. It sits in the page's bottom dock, under the Undo message
 * when both show.
 */
export function StagedChangesLeaveGuard({
  waiting,
  uploading = false,
}: {
  waiting: number;
  /** A video upload is running: leaving stops it. */
  uploading?: boolean;
}) {
  const guarding = waiting > 0 || uploading;
  useBeforeUnloadWarning(guarding);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      (waiting > 0 &&
        editorBase(currentLocation.pathname) !==
          editorBase(nextLocation.pathname)) ||
      // The Edit lesson page is another page: the upload would stop there too.
      (uploading &&
        editorPage(currentLocation.pathname) !==
          editorPage(nextLocation.pathname)),
  );
  const blocked = blocker.state === "blocked";
  const textId = useId();
  const stayRef = useRef<HTMLButtonElement | null>(null);
  // Where focus was when the question showed (the link that was used).
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // A Save or Undo while the question is open answers it.
  useEffect(() => {
    if (blocked && !guarding) blocker.proceed();
  }, [blocker, blocked, guarding]);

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
      aria-label={
        uploading && waiting > 0
          ? "Leave while a video uploads and changes wait for their Save?"
          : uploading
            ? "Leave while a video uploads?"
            : "Leave without saving?"
      }
      aria-describedby={textId}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        stay();
      }}
      className="pointer-events-auto mt-2 flex w-full max-w-xl flex-wrap items-center justify-between gap-3 rounded-xl border border-[color-mix(in_srgb,var(--status-changes)_40%,transparent)] bg-(--surface) px-4 py-3 text-[calc(0.86rem*var(--le-scale,1))] text-(--text) shadow-(--card-shadow)"
    >
      <span id={textId} className="min-w-0 flex-1 basis-60">
        {uploading && waiting > 0
          ? "A video is still uploading, and a price or access change is still waiting for its Save. If you leave, the upload stops and the change is lost."
          : uploading
            ? "A video is still uploading. If you leave, it stops. Open the lesson again and choose the same file to carry on from where it stopped."
            : waiting === 1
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
          {uploading && waiting > 0
            ? "Leave and lose both"
            : uploading
              ? "Leave and stop the upload"
              : "Leave without saving"}
        </Button>
      </span>
    </div>
  );
}
