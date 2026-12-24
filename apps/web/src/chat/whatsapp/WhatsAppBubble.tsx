import { FileIcon } from "@phosphor-icons/react/File";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { MapPinIcon as MapPin } from "@phosphor-icons/react/MapPin";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import { StickerIcon as Sticker } from "@phosphor-icons/react/Sticker";
import { UserIcon } from "@phosphor-icons/react/User";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import type { WhatsAppChatMessage } from "@veolms/contracts";
import { memo, useState } from "react";

import { cn } from "../../lib/utils";
import { BubbleMeta } from "../BubbleMeta";
import { messageTime, nameTone } from "../chatFormat";
import { MessageText } from "../MessageText";
import { TYPE_LABELS } from "./whatsappChatFormat";
import { messageKey } from "./useThreadScroll";
import { WhatsAppTicks } from "./WhatsAppTicks";

const FILES = {
  image: ImageIcon,
  video: VideoCamera,
  audio: Microphone,
  document: FileIcon,
  sticker: Sticker,
  location: MapPin,
  contacts: UserIcon,
} as const;

/** A file we can't show yet, a place or a contact: what it is, in a row. */
function Attachment({ message }: { message: WhatsAppChatMessage }) {
  const { type, fileName } = message;
  if (!(type in FILES)) return null;
  const Icon = FILES[type as keyof typeof FILES];
  return (
    <div className="mb-1 flex min-w-0 items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--text)_7%,transparent)] px-2.5 py-2 text-(--text-secondary)">
      <Icon size={20} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 break-words">
        {TYPE_LABELS[type]}
        {fileName ? ` · ${fileName}` : ""}
      </span>
    </div>
  );
}

/**
 * Why it did not go, and Retry: pressed once, so one failed message can't be
 * sent again and again.
 */
function FailedNote({
  message,
  onRetry,
}: {
  message: WhatsAppChatMessage;
  onRetry?: ((message: WhatsAppChatMessage) => void) | undefined;
}) {
  const [retried, setRetried] = useState(false);
  return (
    <div className="mt-0.5 flex max-w-[84%] flex-wrap items-center justify-end gap-x-2 text-[0.78rem] text-red-500">
      <span role="alert">{message.error || "Not sent."}</span>
      {onRetry && !retried ? (
        <button
          type="button"
          onClick={() => {
            setRetried(true);
            onRetry(message);
          }}
          className="min-h-11 cursor-pointer border-0 bg-transparent px-1 font-semibold text-(--accent-ink) underline"
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}

export const WhatsAppBubble = memo(function WhatsAppBubble({
  message,
  firstOfRun,
  viewerId,
  onRetry,
}: {
  message: WhatsAppChatMessage;
  firstOfRun: boolean;
  viewerId: string | null;
  /** Given for words that did not go and can be sent again. */
  onRetry?: ((message: WhatsAppChatMessage) => void) | undefined;
}) {
  const outgoing = message.direction === "outgoing";
  const colleague =
    message.sentBy && message.sentBy.id !== viewerId ? message.sentBy : null;
  const time = messageTime(message.at);
  const ticks = outgoing ? <WhatsAppTicks status={message.status} /> : null;
  return (
    <div
      data-message={messageKey(message)}
      className={cn(
        "flex flex-col px-2 sm:px-3",
        outgoing ? "items-end" : "items-start",
        firstOfRun ? "mt-2.5" : "mt-0.5",
      )}
    >
      <div
        className={cn(
          "relative max-w-[min(68%,560px)] min-w-24 rounded-[20px] px-2.5 pt-2 pb-1.5 text-(length:--chat-text,0.92rem) leading-[1.4] break-words text-(--text) max-[640px]:max-w-[84%]",
          outgoing
            ? "rounded-tr-[6px] bg-(--chat-out)"
            : "rounded-tl-[6px] bg-(--chat-in)",
        )}
      >
        {colleague && firstOfRun ? (
          <div
            className={cn(
              "mb-0.5 text-[0.8rem] font-semibold",
              nameTone(colleague.id),
            )}
          >
            {colleague.name}
          </div>
        ) : null}
        {message.type === "template" ? (
          <div className="mb-0.5 text-[0.74rem] text-(--muted) italic">
            {TYPE_LABELS.template}
          </div>
        ) : null}
        <Attachment message={message} />
        <div className="whitespace-pre-wrap break-words">
          {message.type === "unsupported" ? (
            <span className="text-(--muted) italic">
              <Prohibit
                size={15}
                aria-hidden="true"
                className="mr-1.5 inline-block align-[-0.15em]"
              />
              This message can’t be shown here.
            </span>
          ) : message.text ? (
            <MessageText text={message.text} />
          ) : message.type === "template" ? (
            <span>{message.templateName}</span>
          ) : null}
          {/* Keeps the last line clear of the time, as in Chat's bubbles. */}
          <BubbleMeta spacer overlay={false} time={time} ticks={ticks} />
        </div>
        <BubbleMeta overlay={false} time={time} ticks={ticks} />
      </div>
      {message.status === "failed" ? (
        <FailedNote message={message} onRetry={onRetry} />
      ) : null}
    </div>
  );
});
