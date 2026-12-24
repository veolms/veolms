import type { WhatsAppChat } from "@veolms/contracts";
import { useState } from "react";

import { useCapabilities } from "../../services/authorization";
import { SendChatTemplate } from "./SendChatTemplate";
import { useReplyWindow } from "./useReplyWindow";
import { timeLeft } from "./whatsappChatFormat";
import { WhatsAppComposer } from "./WhatsAppComposer";

/** The line about time left shows only this near the end. */
const WARN_MS = 3 * 60 * 60_000;

/**
 * The message box while we may write freely (24 hours after their last
 * message), else the way to send a template.
 */
export function ReplyFooter({
  chat,
  onSend,
  onToast,
}: {
  chat: WhatsAppChat;
  onSend: (text: string) => void;
  onToast: (message: string) => void;
}) {
  const left = useReplyWindow(chat.replyUntil);
  const [sendingTemplate, setSendingTemplate] = useState(false);
  // Templates are Marketing's: without it they can't be listed.
  const canPick = useCapabilities().can("marketing.manage");
  return (
    <div className="shrink-0 border-t border-solid border-(--chat-line) bg-(--chat-panel) pb-[max(0.5rem,var(--app-inset-bottom))] min-[641px]:[:root[data-content-layout=framed]_&]:pb-2">
      {left > 0 ? (
        <>
          {left <= WARN_MS ? (
            <p className="m-0 px-4 pt-2 text-center text-[0.78rem] text-(--muted)">
              You can reply for {timeLeft(left)}
            </p>
          ) : null}
          <WhatsAppComposer chatId={chat.id} onSend={onSend} />
        </>
      ) : (
        <div className="flex flex-col items-center gap-2 px-4 pt-3 pb-1 text-center">
          <p role="status" className="m-0 text-[0.88rem] text-(--muted)">
            {chat.replyUntil
              ? "They last wrote more than 24 hours ago."
              : "Start with a template. You can write freely once they reply."}
          </p>
          {canPick ? (
            <button
              type="button"
              onClick={() => setSendingTemplate(true)}
              className="min-h-11 cursor-pointer rounded-full border-0 bg-(--accent) px-5 text-[0.9rem] font-semibold text-(--on-accent) hover:bg-(--accent-hover)"
            >
              Send template
            </button>
          ) : (
            <p className="m-0 text-[0.8rem] text-(--muted)">
              A teammate with Marketing access can send a template.
            </p>
          )}
        </div>
      )}
      {sendingTemplate ? (
        <SendChatTemplate
          chat={chat}
          onClose={() => setSendingTemplate(false)}
          onSent={() => {
            setSendingTemplate(false);
            onToast("Template sent");
          }}
        />
      ) : null}
    </div>
  );
}
