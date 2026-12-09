import type { ChatAttachment } from "@veolms/contracts";

import { chatService } from "../../services/chat";
import { cn } from "../../lib/utils";
import { ChatImage } from "../ChatImage";

/** How many tiles a row shows before "+N". */
const MAX_TILES = { step: 4, row: 6 } as const;

/**
 * Screenshots Claude took while working, as the Claude app shows them:
 * small thumbnails under the steps that took them, larger tiles when
 * they stand on their own. A tap opens the chat's viewer on that
 * picture, with every picture of the reply to swipe through.
 */
export function ReplyPictures({
  pictures,
  size,
  onOpen,
}: {
  /** This row's pictures (null: its file message has not loaded yet). */
  pictures: (ChatAttachment | null)[];
  /** "step": under a step row; "row": on their own in the reply. */
  size: "step" | "row";
  onOpen: (attachment: ChatAttachment) => void;
}) {
  const max = MAX_TILES[size];
  const shown = pictures.slice(0, max);
  const more = pictures.length - shown.length;
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap gap-1.5",
        size === "step" && "pl-7",
      )}
    >
      {shown.map((picture, index) => {
        const last = index === shown.length - 1 && more > 0;
        const tile = cn(
          "relative shrink-0 overflow-hidden rounded-md border border-(--chat-line) bg-(--chat-input)",
          size === "step"
            ? "h-11 w-16"
            : "h-24 w-36 max-[640px]:h-20 max-[640px]:w-28",
        );
        if (!picture) {
          return (
            <span
              key={`wait-${index}`}
              aria-hidden="true"
              className={cn(tile, "animate-pulse motion-reduce:animate-none")}
            />
          );
        }
        return (
          <button
            key={picture.id}
            type="button"
            onClick={() => onOpen(picture)}
            aria-label={
              last
                ? `Open pictures, ${more} more`
                : `Open picture ${picture.name}`
            }
            className={cn(
              tile,
              "cursor-pointer p-0 hover:border-(--chat-line-strong) focus-visible:outline-2 focus-visible:outline-(--accent)",
            )}
          >
            <ChatImage
              src={chatService.fileUrl(picture)}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover object-top"
            />
            {last ? (
              <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-[0.9rem] font-semibold text-white">
                +{more}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
