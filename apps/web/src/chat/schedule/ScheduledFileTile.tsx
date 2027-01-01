import type { ChatAttachment } from "@veolms/contracts";
import { XIcon as X } from "@phosphor-icons/react/X";

import { chatService } from "../../services/chat";
import { FileSheet, ScheduledPicture, isPicture } from "./ScheduledFiles";
import { useSoundPlayback } from "./useSoundPlayback";

/** A file of an open message: press to look at it, or take it out. */
export function ScheduledFileTile({
  file,
  onLook,
  onRemove,
}: {
  file: ChatAttachment;
  onLook: () => void;
  onRemove: () => void;
}) {
  const sound = useSoundPlayback(chatService.fileUrl(file));
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={
          file.kind === "audio"
            ? `${sound.playing ? "Pause" : "Play"} ${file.name}`
            : `Look at ${file.name}`
        }
        title={file.name}
        // A sound has nothing to look at: it plays.
        onClick={file.kind === "audio" ? sound.toggle : onLook}
        className="relative flex aspect-[1.12] w-full cursor-pointer flex-col items-center justify-center gap-1.75 overflow-hidden rounded-lg border-0 bg-(--chat-input) p-0 text-(--text) after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_14%,transparent)] after:content-[''] focus-visible:outline-2 focus-visible:outline-(--accent)"
      >
        {isPicture(file) ? (
          <ScheduledPicture file={file} />
        ) : (
          <>
            <FileSheet file={file} />
            <span className="w-full truncate px-1.75 text-[0.75rem] font-medium">
              {file.name}
            </span>
          </>
        )}
      </button>
      <button
        type="button"
        aria-label={`Remove ${file.name}`}
        onClick={onRemove}
        className="absolute -top-1.5 -right-1.5 grid size-6 cursor-pointer place-items-center rounded-full border-0 bg-(--text) p-0 text-(--chat-bg) shadow-[0_0_0_2px_var(--chat-panel)] after:absolute after:-inset-2.25 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
      >
        <X size={11} weight="bold" />
      </button>
    </div>
  );
}
