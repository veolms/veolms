import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { EnvelopeIcon as Envelope } from "@phosphor-icons/react/Envelope";
import { StudentIcon as Student } from "@phosphor-icons/react/Student";
import type { WhatsAppChat, WhatsAppChatMessage } from "@veolms/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { getApiError } from "../../lib/api-error";
import { copyTextToClipboard } from "../../lib/clipboard";
import { shownNumber } from "../../marketing/whatsapp/templates/shownNumber";
import { useCapabilities } from "../../services/authorization";
import {
  useReadWhatsAppChat,
  useWhatsAppChatMessages,
  useWhatsAppOutbox,
  type OutgoingWhatsAppMessage,
} from "../../services/whatsapp-chats";
import { ChatHeader, chatIconButton } from "../ChatControls";
import { ChatThreadSkeleton } from "../ChatSkeletons";
import { ReplyFooter } from "./ReplyFooter";
import { useReplyWindow } from "./useReplyWindow";
import { personOf } from "./whatsappChatFormat";
import { WhatsAppThread } from "./WhatsAppThread";

/** Words still on their way, shaped like the server's messages. */
const asMessage = (item: OutgoingWhatsAppMessage): WhatsAppChatMessage => ({
  id: item.clientId,
  clientId: item.clientId,
  direction: "outgoing",
  type: "text",
  text: item.text,
  fileName: null,
  templateName: null,
  status: item.error ? "failed" : "pending",
  error: item.error ?? null,
  sentBy: null,
  at: item.at,
});

function useDocumentVisible() {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const read = () => setVisible(document.visibilityState === "visible");
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, []);
  return visible;
}

export function WhatsAppConversation({
  chat,
  viewerId,
  onBack,
  onToast,
}: {
  chat: WhatsAppChat;
  viewerId: string | null;
  onBack: () => void;
  onToast: (message: string) => void;
}) {
  const navigate = useNavigate();
  const canViewStudents = useCapabilities().can("student.read");
  const thread = useWhatsAppChatMessages(chat.id);
  const { outgoing, send, retry } = useWhatsAppOutbox(chat.id, thread.messages);
  const { mutate: markRead } = useReadWhatsAppChat();

  const messages = useMemo(() => {
    const arrived = new Set(thread.messages.map((m) => m.clientId));
    return [
      ...thread.messages,
      ...outgoing.filter((o) => !arrived.has(o.clientId)).map(asMessage),
    ];
  }, [thread.messages, outgoing]);

  // Read once their newest message is in view. Only a newer one reads it
  // again, so "Mark as unread" stays.
  const [atBottom, setAtBottom] = useState(true);
  const visible = useDocumentVisible();
  const newestTheirs = thread.messages
    .filter((m) => m.direction === "incoming")
    .at(-1)?.id;
  const readUpTo = useRef<string>(undefined);
  useEffect(() => {
    if (!visible || !atBottom || !newestTheirs) return;
    if (readUpTo.current === newestTheirs) return;
    readUpTo.current = newestTheirs;
    markRead({ id: chat.id });
  }, [visible, atBottom, newestTheirs, chat.id, markRead]);

  const onRetry = useCallback(
    (message: WhatsAppChatMessage) => {
      // One the server holds as failed goes again as a new message.
      if (message.id === message.clientId) retry(message.id);
      else send(message.text!);
    },
    [retry, send],
  );

  const windowOpen = useReplyWindow(chat.replyUntil) > 0;
  const { title, unnamed } = personOf(chat);
  const student = canViewStudents ? chat.student : null;
  const viewStudent = student?.username
    ? () => void navigate(`/students/${encodeURIComponent(student.username!)}`)
    : undefined;

  return (
    <section
      aria-label={title}
      className="relative flex h-full min-w-0 flex-1 flex-col bg-(--chat-bg)"
    >
      <ChatHeader
        title={title}
        subtitle={unnamed ? "" : shownNumber(chat.phoneNo)}
        active={false}
        avatar={{ url: chat.student?.avatarUrl ?? null, unnamed }}
        infoLabel="View student"
        onBack={onBack}
        onOpenInfo={viewStudent}
      >
        <DropdownMenu>
          <DropdownMenuTrigger
            className={`${chatIconButton} size-11`}
            aria-label="Chat options"
          >
            <DotsThreeVertical size={24} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 min-w-0">
            {viewStudent ? (
              <DropdownMenuItem dismissBeforeClick onClick={viewStudent}>
                <Student size={18} aria-hidden="true" /> View student
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              onClick={() => {
                markRead({ id: chat.id, unread: true });
                onToast("Marked as unread");
              }}
            >
              <Envelope size={18} aria-hidden="true" /> Mark as unread
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() =>
                void copyTextToClipboard(chat.phoneNo).then(() =>
                  onToast("Number copied"),
                )
              }
            >
              <Copy size={18} aria-hidden="true" /> Copy number
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ChatHeader>

      <div className="relative flex min-h-0 flex-1 flex-col [background:var(--chat-wall,var(--chat-bg))]">
        <div className="chat-wallpaper" aria-hidden="true" />
        {thread.isPending ? (
          <ChatThreadSkeleton />
        ) : thread.isError && !thread.data ? (
          <div className="relative flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-(--muted)">
            <p className="m-0">{getApiError(thread.error).message}</p>
            <button
              type="button"
              onClick={() => void thread.refetch()}
              className="min-h-11 cursor-pointer border-0 bg-transparent font-semibold text-(--accent-ink) underline"
            >
              Try again
            </button>
          </div>
        ) : (
          <WhatsAppThread
            messages={messages}
            viewerId={viewerId}
            hasOlder={thread.hasNextPage}
            loadingOlder={thread.isFetchingNextPage}
            onLoadOlder={() => void thread.fetchNextPage()}
            onRetry={windowOpen ? onRetry : undefined}
            onAtBottom={setAtBottom}
          />
        )}
      </div>

      <ReplyFooter chat={chat} onSend={send} onToast={onToast} />
    </section>
  );
}
