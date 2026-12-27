import { XIcon as X } from "@phosphor-icons/react/X";
import { useEffect, useRef } from "react";
import { ChatVideoFrame } from "../../chat/ChatVideoFrame";
import { useLockPageScroll } from "../../components/layers/pageScrollLock";
import { useBackDismiss } from "../../navigation/useBackDismiss";
import {
  type AttachmentVisualItem,
  getAttachmentCategory,
  getAttachmentVisualUrl,
} from "./types";

interface AttachmentViewerDialogProps {
  /** The image or video to show; null keeps the dialog closed. */
  attachment: AttachmentVisualItem | null;
  /** Called once the dialog has closed, by any route (Escape, backdrop, X). */
  onClose: () => void;
}

/**
 * Full-screen viewer for an image or video attachment. Shared by posted
 * attachments and the composer chips so both open the same way.
 */
export function AttachmentViewerDialog({
  attachment,
  onClose,
}: AttachmentViewerDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (attachment && !dialog.open && typeof dialog.showModal === "function") {
      dialog.showModal();
    }
    if (!attachment && dialog.open && typeof dialog.close === "function") {
      dialog.close();
    }
  }, [attachment]);

  const closeViewer = () => {
    const dialog = dialogRef.current;
    if (dialog?.open && typeof dialog.close === "function") {
      dialog.close();
    } else {
      onClose();
    }
  };

  useLockPageScroll(attachment !== null);
  useBackDismiss({ open: attachment !== null, onDismiss: closeViewer });

  const visualUrl = attachment ? getAttachmentVisualUrl(attachment) : undefined;
  const isVideo =
    attachment !== null &&
    getAttachmentCategory(attachment.mimeType, attachment.kind) === "video";
  const label = isVideo ? "Video preview" : "Image preview";

  return (
    <dialog
      ref={dialogRef}
      aria-label={attachment ? `${label}: ${attachment.fileName}` : label}
      data-testid="discussion-image-viewer"
      className="fixed top-(--app-inset-top) right-(--app-inset-right) bottom-(--app-inset-bottom) left-(--app-inset-left) z-150 m-auto max-h-[calc(92dvh-var(--app-inset-top)-var(--app-inset-bottom))] max-w-[calc(94vw-var(--app-inset-left)-var(--app-inset-right))] overflow-visible border-0 bg-transparent p-0 text-(--text) backdrop:bg-black/75 backdrop:backdrop-blur-xs"
      onCancel={(event) => {
        event.preventDefault();
        closeViewer();
      }}
      onClose={onClose}
      onKeyDown={(event) => {
        // React bubbles this through the component tree, so without this the
        // comment box around a composer chip would also close on Escape.
        if (event.key === "Escape") event.stopPropagation();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) closeViewer();
      }}
    >
      {attachment && visualUrl && (
        <div className="relative flex max-h-[calc(92dvh-var(--app-inset-top)-var(--app-inset-bottom))] max-w-[calc(94vw-var(--app-inset-left)-var(--app-inset-right))] items-center justify-center">
          {isVideo ? (
            // The app's player, at the video's own shape inside the screen (same as Chat).
            <div
              className="h-[calc(88dvh-var(--app-inset-top)-var(--app-inset-bottom))] w-[calc(92vw-var(--app-inset-left)-var(--app-inset-right))] overflow-hidden"
              onKeyDown={(event) => {
                // Esc still closes the dialog; the player's own keys stay
                // inside it.
                if (event.key !== "Escape") event.stopPropagation();
              }}
            >
              <ChatVideoFrame
                src={visualUrl}
                mimeType={attachment.mimeType}
                title={attachment.fileName}
                width={attachment.width}
                height={attachment.height}
                autoPlay
                downloadUrl={attachment.localPreviewUrl ? undefined : visualUrl}
                className="overflow-hidden rounded-xl bg-black shadow-2xl"
              />
            </div>
          ) : (
            <img
              src={visualUrl}
              alt={attachment.fileName}
              decoding="async"
              className="max-h-[calc(88dvh-var(--app-inset-top)-var(--app-inset-bottom))] max-w-[calc(92vw-var(--app-inset-left)-var(--app-inset-right))] rounded-xl object-contain shadow-2xl"
            />
          )}
          <button
            type="button"
            aria-label={`Close ${label.toLowerCase()}`}
            onClick={closeViewer}
            className="fixed top-[max(1rem,var(--app-inset-top))] right-[max(1rem,var(--app-inset-right))] z-10 grid size-10 place-items-center rounded-full border border-[color-mix(in_srgb,var(--text)_14%,transparent)] bg-(--surface) text-(--text) shadow-xl transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          >
            <X size={18} weight="bold" />
          </button>
        </div>
      )}
    </dialog>
  );
}
