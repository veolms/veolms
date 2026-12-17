import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { useBlocker } from "react-router";
import { CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Button } from "../../components/Button";
import { useBeforeUnloadWarning } from "../../hooks/useBeforeUnloadWarning";
import {
  LEAVE_UNSAVED_NOTES,
  hasUnsavedLessonNotes,
  subscribeToUnsavedLessonNotes,
} from "../../store/unsavedLessonNotes";
import {
  cancelKeptUpload,
  pauseKeptUploads,
  retryKeptUpload,
  useKeptUploads,
  useNewBuildWaiting,
  useUploadsRunning,
  type KeptUpload,
} from "../../store/lessonVideoUploadKeeper";

/**
 * The editor page an address belongs to: the Edit lesson page is its own
 * page; every other /courses/:id/edit/… address is the course editor.
 */
function editorPage(pathname: string): string {
  const lesson = /^\/courses\/[^/]+\/edit\/lessons\/[^/]+/u.exec(pathname);
  if (lesson) return lesson[0];
  const course = /^\/courses\/(?:create|[^/]+\/edit)/u.exec(pathname);
  return course ? course[0] : pathname;
}

function statusText(upload: KeptUpload): string {
  switch (upload.status) {
    case "uploading":
      return upload.note ?? `Uploading… ${upload.percent}%`;
    case "confirming":
      return "Confirming upload…";
    case "processing":
      return "Sent. Waiting to be added to the lesson…";
    case "attaching":
      return "Adding it to the lesson…";
    case "attach-failed":
      return upload.error ?? "It could not be added to the lesson.";
    case "failed":
      return upload.error ?? "The upload failed.";
  }
}

function UploadRow({ upload }: { upload: KeptUpload }) {
  const failed =
    upload.status === "failed" || upload.status === "attach-failed";
  // A video that was sent but could not be processed has nothing to retry
  // here: only a failed transfer, or a refused attach, can be sent again.
  const canRetry =
    failed && !(upload.status === "failed" && upload.mediaAssetId);
  const sending =
    upload.status === "uploading" || upload.status === "confirming";
  return (
    <li className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <span className="min-w-0 truncate text-[0.82rem] font-semibold">
          {upload.label}
        </span>
        <span className="flex shrink-0 gap-1.5">
          {canRetry ? (
            <Button
              variant="quiet"
              className="h-8 px-3 text-[0.76rem]"
              onClick={() => retryKeptUpload(upload.key)}
            >
              Retry
            </Button>
          ) : null}
          {upload.status === "failed" ? (
            <Button
              variant="quiet"
              className="h-8 px-3 text-[0.76rem]"
              aria-label={`Dismiss the failed upload of ${upload.label}`}
              onClick={() => cancelKeptUpload(upload.key)}
            >
              Dismiss
            </Button>
          ) : null}
        </span>
      </div>
      <p className="m-0 flex min-w-0 items-center gap-1.5 text-[0.76rem] text-(--muted)">
        {failed ? (
          <WarningCircle
            size={14}
            weight="fill"
            className="shrink-0 text-amber-400"
          />
        ) : (
          <CircleNotch
            size={14}
            className="shrink-0 animate-spin text-(--accent)"
          />
        )}
        <span className="min-w-0 break-words">{statusText(upload)}</span>
      </p>
      {sending ? (
        <div
          role="progressbar"
          aria-label={`Upload of ${upload.label}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={upload.percent}
          className="h-1.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)]"
        >
          <div
            className="h-full rounded-full bg-(--accent) transition-[width] duration-200"
            style={{ width: `${upload.percent}%` }}
          />
        </div>
      ) : null}
    </li>
  );
}

/**
 * The question asked before leaving the Edit lesson page while a video
 * uploads, or while its notes are not saved (or both, in one question).
 * Its own component so a page that asks the question itself (the course
 * editor, in StagedChangesLeaveGuard) registers no second blocker: a router
 * keeps only the last one. The notes editor registers none either.
 */
function UploadLeaveQuestion({ idle }: { idle: boolean }) {
  const uploading = !idle;
  const notesUnsaved = useSyncExternalStore(
    subscribeToUnsavedLessonNotes,
    () => hasUnsavedLessonNotes(),
    () => false,
  );
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      (uploading &&
        editorPage(currentLocation.pathname) !==
          editorPage(nextLocation.pathname)) ||
      // Another part of the page (?part=) is not leaving it.
      (notesUnsaved && currentLocation.pathname !== nextLocation.pathname),
  );
  const blocked = blocker.state === "blocked";
  const textId = useId();
  const stayRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // An upload that ended or notes that were saved while the question was
  // open answer it.
  useEffect(() => {
    if (blocked && !uploading && !notesUnsaved) blocker.proceed();
  }, [blocker, blocked, uploading, notesUnsaved]);

  useEffect(() => {
    if (!blocked) return;
    const active = document.activeElement;
    returnFocusRef.current = active instanceof HTMLElement ? active : null;
    stayRef.current?.focus();
  }, [blocked]);

  const stay = () => {
    blocker.reset?.();
    const back = returnFocusRef.current;
    returnFocusRef.current = null;
    if (back?.isConnected) requestAnimationFrame(() => back.focus());
  };

  if (!blocked) return null;

  return (
    <div
      role="alertdialog"
      aria-label={
        uploading && notesUnsaved
          ? "Leave while a video uploads and notes wait for their Save?"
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
      className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-[color-mix(in_srgb,var(--status-changes)_40%,transparent)] bg-(--surface) px-4 py-3 text-[0.86rem] text-(--text) shadow-(--card-shadow)"
    >
      <span id={textId} className="min-w-0 flex-1 basis-60">
        {uploading && notesUnsaved
          ? "A video is still uploading, and these notes have changes that are not saved. If you leave, the upload stops and the changes are lost."
          : uploading
            ? "A video is still uploading. If you leave, it stops. Open the lesson again and choose the same file to carry on from where it stopped."
            : LEAVE_UNSAVED_NOTES}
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
          onClick={() => blocker.proceed?.()}
          className="max-sm:h-11"
        >
          {uploading && notesUnsaved
            ? "Leave and lose both"
            : uploading
              ? "Leave and stop the upload"
              : "Leave without saving"}
        </Button>
      </span>
    </div>
  );
}

/**
 * Every video upload of this editor page, with its percent, any failure and
 * a Retry. It also guards the uploads: closing or reloading the tab, or
 * leaving the editor page by a link, asks first; leaving for good stops the
 * uploads that are still sending (their parts are kept, so choosing the
 * same file again carries on from there).
 *
 * Put it in the page's bottom dock. The keeper itself lives outside the
 * page (store/lessonVideoUploadKeeper.ts): the tray only shows it.
 */
export function UploadTray({
  leaveQuestion = true,
}: {
  leaveQuestion?: boolean;
}) {
  const uploads = useKeptUploads();
  const newBuildWaiting = useNewBuildWaiting();
  const running = useUploadsRunning();
  const idle = !running;

  useBeforeUnloadWarning(running);
  useEffect(() => () => pauseKeptUploads(), []);

  return (
    <div className="pointer-events-auto mt-2 flex empty:hidden w-full max-w-xl flex-col gap-3">
      {leaveQuestion ? <UploadLeaveQuestion idle={idle} /> : null}

      {uploads.length > 0 || newBuildWaiting ? (
        <section
          aria-label="Video uploads"
          className="flex flex-col gap-3 rounded-xl bg-(--surface) px-4 py-3 text-(--text) shadow-(--card-shadow)"
        >
          {uploads.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {uploads.map((upload) => (
                <UploadRow key={upload.key} upload={upload} />
              ))}
            </ul>
          ) : null}
          {newBuildWaiting ? (
            <p role="status" className="m-0 text-[0.8rem] text-(--muted)">
              {running
                ? "A new version is ready. Reload when your uploads finish."
                : "A new version is ready."}
              {idle ? (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="cursor-pointer border-none bg-transparent p-0 font-semibold text-(--accent) underline"
                  >
                    Reload now
                  </button>
                </>
              ) : null}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

/** The tray in a bottom dock of its own, for a page without one. */
export function UploadTrayDock() {
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-4 z-150 mx-auto flex max-w-xl flex-col items-center max-[640px]:bottom-[calc(58px+12px+var(--app-viewport-safe-area-bottom,0px))]">
      <UploadTray />
    </div>
  );
}
