import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { MusicNotesIcon as MusicNotes } from "@phosphor-icons/react/MusicNotes";
import { XIcon as X } from "@phosphor-icons/react/X";

import { useAssistantName } from "../../services/assistant";
import type { OutgoingFile } from "../../services/chat";

/**
 * Files picked in Claude's chat, as the Claude app shows them: small
 * cards inside the message box, each with a remove button, sent with the
 * message. (Other chats open the photo editor instead.)
 */
export function AssistantAttachmentTray({
  files,
  onRemove,
}: {
  files: OutgoingFile[];
  onRemove: (localId: string) => void;
}) {
  const name = useAssistantName();
  if (files.length === 0) return null;
  return (
    <ul
      aria-label={`Files to send to ${name}`}
      className="m-0 mb-2 flex list-none gap-2 overflow-x-auto p-0 pt-1"
    >
      {files.map((file) => (
        <li key={file.localId} className="relative shrink-0">
          <div className="flex size-24 items-center justify-center overflow-hidden rounded-xl border border-(--chat-line-strong) bg-(--chat-input) max-[640px]:size-20">
            {file.previewUrl && file.kind === "image" ? (
              <img
                src={file.previewUrl}
                alt={file.name}
                decoding="async"
                className="size-full object-cover object-top"
              />
            ) : file.previewUrl && file.kind === "video" ? (
              <video
                src={file.previewUrl}
                muted
                playsInline
                preload="metadata"
                aria-label={file.name}
                className="size-full object-cover"
              />
            ) : (
              <span className="flex w-full flex-col items-center gap-1 px-2 text-center text-(--muted)">
                {file.kind === "audio" ? (
                  <MusicNotes size={22} aria-hidden="true" />
                ) : (
                  <FileText size={22} aria-hidden="true" />
                )}
                <span className="line-clamp-2 w-full text-[0.68rem] leading-tight break-all text-(--text)">
                  {file.name}
                </span>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onRemove(file.localId)}
            aria-label={`Remove ${file.name}`}
            className="absolute -top-1.5 -right-1.5 inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-(--chat-line-strong) bg-(--chat-panel) p-0 text-(--text) shadow-sm hover:bg-(--chat-hover)"
          >
            <X size={12} weight="bold" />
          </button>
        </li>
      ))}
    </ul>
  );
}
