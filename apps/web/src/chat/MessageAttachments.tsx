import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { ImageBrokenIcon as ImageBroken } from "@phosphor-icons/react/ImageBroken";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import type { ChatAttachment, ChatMessage } from "@veolms/contracts";

import { useCallback, useState } from "react";

import { chatService } from "../services/chat";
import { fileTone } from "../lib/fileTone";
import { cn } from "../lib/utils";
import { formatBytes, formatDuration } from "./chatFormat";
import {
  ChatImage,
  LOST_PHOTO,
  retryChatPhoto,
  useChatPhotoFailed,
} from "./ChatImage";
import { previewKind } from "./FilePreview";
import { PdfFirstPage } from "./PdfFirstPage";
import { VoiceMessage } from "./VoiceMessage";
import { VideoThumb } from "./VideoThumb";

export interface ViewableMedia {
  url: string;
  /** A document ("file") opens in the same viewer, as in WhatsApp. */
  kind: "image" | "video" | "file";
  /** The attachment itself (a document is read and drawn from it). */
  attachment: ChatAttachment;
  name: string;
  mimeType?: string;
  width?: number | null;
  height?: number | null;
  /** Who sent it and when, for the viewer's header (WhatsApp's "You · Today at 1:15 AM"). */
  senderName?: string;
  senderAvatarUrl?: string | null;
  /** The sender's own name, for the avatar's initials ("You" is not one). */
  senderAvatarName?: string;
  sentAt?: string;
  /** The message it came in: the viewer's bar acts on it (reply, star…). */
  message?: ChatMessage;
}

/** A message's photos, videos and documents, as the viewer shows them. */
export function viewableMediaOf(
  attachments: ChatAttachment[],
  sent?: {
    senderName?: string;
    senderAvatarUrl?: string | null;
    senderAvatarName?: string;
    sentAt?: string;
    message?: ChatMessage;
  },
): ViewableMedia[] {
  return attachments
    .filter(
      (a) => a.kind === "image" || a.kind === "video" || a.kind === "file",
    )
    .map((a) => ({
      url: chatService.fileUrl(a),
      kind: a.kind as "image" | "video" | "file",
      attachment: a,
      name: a.name,
      mimeType: a.mimeType,
      width: a.width,
      height: a.height,
      ...sent,
    }));
}

/**
 * The files of one message: a photo/video grid (up to 4 tiles, "+N" on the
 * last, as WhatsApp groups an album), voice messages and documents.
 * Space is reserved from the stored size so the list never jumps.
 */
export function MessageAttachments({
  attachments,
  outgoing,
  onOpenMedia,
}: {
  attachments: ChatAttachment[];
  outgoing: boolean;
  onOpenMedia: (items: ViewableMedia[], index: number) => void;
}) {
  const media = attachments.filter(
    (a) => a.kind === "image" || a.kind === "video",
  );
  const others = attachments.filter(
    (a) => a.kind === "audio" || a.kind === "file",
  );
  const viewable = viewableMediaOf(media);

  return (
    <div className="flex flex-col gap-1">
      {media.length > 0 ? (
        // The photo (or grid) is cut to the bubble's leaf: soft corners
        // but one, tight at the top on the sender's side, so a square
        // picture still shows the bubble's shape.
        <div
          className={
            outgoing
              ? "w-fit max-w-full overflow-hidden rounded-[16px] rounded-tr-[4px]"
              : "w-fit max-w-full overflow-hidden rounded-[16px] rounded-tl-[4px]"
          }
        >
          {media.length === 1 ? (
            <MediaTile
              attachment={media[0]!}
              single
              onOpen={() => onOpenMedia(viewable, 0)}
            />
          ) : (
            <div className="grid w-72 max-w-full grid-cols-2 gap-1">
              {media.slice(0, 4).map((attachment, index) => (
                <MediaTile
                  // A photo keeps its tile when the message is sent (the
                  // server gives the file another id).
                  key={
                    attachment.kind === "image"
                      ? `photo-${index}`
                      : attachment.id
                  }
                  attachment={attachment}
                  more={index === 3 && media.length > 4 ? media.length - 4 : 0}
                  // Three: the last has the second row to itself, as in
                  // WhatsApp, not one box of two with nothing beside it.
                  wide={media.length === 3 && index === 2}
                  onOpen={() => onOpenMedia(viewable, index)}
                />
              ))}
            </div>
          )}
        </div>
      ) : null}
      {others.map((attachment, index) =>
        attachment.kind === "audio" ? (
          <VoiceMessage
            // Not the id: the server gives the file another one once sent,
            // and the player must stay.
            key={`audio-${index}`}
            src={chatService.fileUrl(attachment)}
            durationMs={attachment.durationMs}
            waveform={attachment.waveform}
            transcript={attachment.transcript}
            outgoing={outgoing}
            readBlob={() => chatService.readFileBlob(attachment)}
          />
        ) : (
          <FileTile
            key={attachment.id}
            attachment={attachment}
            onOpen={() => onOpenMedia(viewableMediaOf([attachment]), 0)}
          />
        ),
      )}
    </div>
  );
}

function MediaTile({
  attachment,
  single = false,
  more = 0,
  wide = false,
  onOpen,
}: {
  attachment: ChatAttachment;
  single?: boolean;
  more?: number;
  /** Across both columns of the grid, as high as the tiles above it. */
  wide?: boolean;
  onOpen: () => void;
}) {
  const ratio =
    attachment.width && attachment.height
      ? Math.min(1.6, Math.max(0.6, attachment.height / attachment.width))
      : 0.75;
  const url = chatService.fileUrl(attachment);
  // A photo that could not be loaded: a tap tries again instead of opening.
  const failed = useChatPhotoFailed(url) && more === 0;
  // A sent video can be saved from the chat without opening it (a file
  // still uploading has nothing to save yet).
  const downloadable =
    attachment.kind === "video" && more === 0 && !url.startsWith("blob:");
  return (
    <div
      className={cn(
        "relative",
        single
          ? "w-72 max-w-full"
          : wide
            ? "col-span-2 aspect-[2/1] w-full"
            : "aspect-square w-full",
      )}
      style={single ? { aspectRatio: `1 / ${ratio}` } : undefined}
    >
      <button
        type="button"
        onClick={failed ? () => retryChatPhoto(url) : onOpen}
        aria-label={
          attachment.kind === "video"
            ? `Play video ${attachment.name}`
            : failed
              ? `Photo ${attachment.name} couldn’t load. Try again`
              : `Open photo ${attachment.name}`
        }
        className={`relative block size-full cursor-pointer overflow-hidden border-0 bg-(--chat-input) p-0 ${single ? "" : "rounded-[4px]"}`}
      >
        {attachment.kind === "image" ? (
          <ChatImage
            src={url}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
            failure={
              // A lost one has nothing to try again: the icon alone.
              url === LOST_PHOTO ? undefined : (
                <span
                  data-photo-state="failed"
                  className="flex size-full flex-col items-center justify-center gap-1 px-2 text-center text-[0.72rem] leading-snug text-(--muted)"
                >
                  <ImageBroken size={24} aria-hidden="true" />
                  Couldn’t load. Tap to try again
                </span>
              )
            }
          />
        ) : (
          <>
            <VideoThumb src={url} className="size-full object-cover" />
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-black/55 text-white">
                <Play size={22} weight="fill" />
              </span>
            </span>
            {attachment.durationMs ? (
              <span className="absolute bottom-1.5 left-2 text-[0.72rem] font-semibold text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">
                {formatDuration(attachment.durationMs)}
              </span>
            ) : null}
          </>
        )}
        {more > 0 ? (
          <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-2xl font-bold text-white">
            +{more}
          </span>
        ) : null}
      </button>
      {downloadable ? (
        <a
          href={chatService.fileUrl(attachment, true)}
          download={attachment.name}
          aria-label={`Download ${attachment.name}`}
          title={`Download (${formatBytes(attachment.size)})`}
          className="absolute top-1.5 right-1.5 inline-flex size-8 items-center justify-center rounded-full bg-black/55 text-white hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-white"
        >
          <DownloadSimple size={20} />
        </a>
      ) : null}
    </div>
  );
}

/** WhatsApp-style document colours by type. */
export { fileTone };

function FileTile({
  attachment,
  onOpen,
}: {
  attachment: ChatAttachment;
  onOpen: () => void;
}) {
  const extension = attachment.name.split(".").pop()?.toUpperCase() ?? "FILE";
  const canPreview = previewKind(attachment) !== null;
  const isPdf = attachment.mimeType === "application/pdf";
  const [pages, setPages] = useState<number | null>(null);
  const onPages = useCallback((count: number) => setPages(count), []);
  return (
    <div className="w-72 max-w-full overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--text)_7%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_11%,transparent)]">
      {isPdf ? (
        // WhatsApp: the top of the first page, tap to read it.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={onOpen}
          className="block w-full cursor-pointer border-0 bg-transparent p-0"
        >
          <PdfFirstPage attachment={attachment} onPages={onPages} />
        </button>
      ) : null}
      <div className="flex items-center">
        <button
          type="button"
          onClick={onOpen}
          aria-label={`${canPreview ? "Open" : "Show"} ${attachment.name}`}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 border-0 bg-transparent py-2.5 pl-2.5 text-left text-(--text)"
        >
          <span
            className={cn(
              "relative flex h-11 w-9 shrink-0 items-end justify-center rounded-md pb-1 text-[0.58rem] font-bold tracking-wide text-white",
              fileTone(extension),
            )}
            aria-hidden="true"
          >
            <FileText
              size={16}
              weight="fill"
              className="absolute top-1.5 opacity-60"
            />
            {extension.slice(0, 4)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[0.88rem] font-semibold">
              {attachment.name}
            </span>
            <span className="block text-[0.72rem] text-(--muted)">
              {pages ? `${pages} page${pages === 1 ? "" : "s"} · ` : ""}
              {extension} · {formatBytes(attachment.size)}
            </span>
          </span>
        </button>
        <a
          href={chatService.fileUrl(attachment, true)}
          download={attachment.name}
          aria-label={`Download ${attachment.name}`}
          className="flex size-11 shrink-0 items-center justify-center text-(--muted) hover:text-(--text)"
        >
          <DownloadSimple size={22} />
        </a>
      </div>
    </div>
  );
}
