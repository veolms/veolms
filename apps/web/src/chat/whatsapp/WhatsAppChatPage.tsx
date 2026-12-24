import type { WhatsAppChatFilter } from "@veolms/contracts";
import { useCallback, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";

import { ToastNotification } from "../../ToastNotification";
import { usePageSearchShortcut } from "../../hooks/usePageSearchShortcut";
import { getApiError } from "../../lib/api-error";
import { useBackDismiss } from "../../navigation/useBackDismiss";
import { useCurrentUser } from "../../services/auth";
import { useCapabilities } from "../../services/authorization";
import {
  useRestoreWhatsAppOutbox,
  useWhatsAppChat,
  useWhatsAppChats,
} from "../../services/whatsapp-chats";
import { ChatFrame } from "../ChatFrame";
import { ChatThreadSkeleton } from "../ChatSkeletons";
import { useChatShortcuts } from "../useChatShortcuts";
import { usePhoneLayout } from "../usePhoneLayout";
import { WHATSAPP_COMPOSER_ID } from "./WhatsAppComposer";
import { WhatsAppChatList, WHATSAPP_SEARCH_ID } from "./WhatsAppChatList";
import { WhatsAppConversation } from "./WhatsAppConversation";
import { WhatsAppHome } from "./WhatsAppHome";

const ROOT = "/chat/whatsapp";
/** History state of a chat opened from the list: back steps to it. */
const OPENED_FROM_LIST = "veolmsChatFromList";

/** WhatsApp conversations in Chats: the team's shared inbox. */
export function WhatsAppChatPage() {
  const { chatId = null } = useParams<{ chatId?: string }>();
  const navigate = useNavigate();
  const viewerId = useCurrentUser().data?.id ?? null;
  const chat = useWhatsAppChat(chatId);
  // The list's own first page, for stepping between chats by keyboard.
  const { chats } = useWhatsAppChats({ filter: "all" });
  const [toast, setToast] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [filter, setFilter] = useState<WhatsAppChatFilter>("all");
  const { can } = useCapabilities();
  usePageSearchShortcut(WHATSAPP_SEARCH_ID);
  // Unsent words go on their way whichever chat is open.
  useRestoreWhatsAppOutbox();

  const open = useCallback(
    (id: string | null) => {
      setStarting(false);
      void navigate(id ? `${ROOT}/${id}` : ROOT, {
        state: id ? { [OPENED_FROM_LIST]: true } : undefined,
      });
    },
    [navigate],
  );

  // On a phone the chat covers the screen: the system's back button goes to
  // the list, as the arrow beside the name does.
  const location = useLocation();
  const phone = usePhoneLayout();
  const openedFromList = Boolean(
    (location.state as Record<string, unknown> | null)?.[OPENED_FROM_LIST],
  );
  const backLayerOpen = Boolean(chatId) && phone;
  useBackDismiss({
    open: backLayerOpen,
    onDismiss: () => {
      if (openedFromList) void navigate(-1);
      else void navigate(ROOT, { replace: true });
    },
  });
  useBackDismiss({ open: starting, onDismiss: () => setStarting(false) });
  const back = () => {
    if (backLayerOpen) window.history.back();
    else open(null);
  };

  function step(delta: number) {
    if (chats.length === 0) return;
    const index = chats.findIndex((item) => item.id === chatId);
    const next = chats[(index + delta + chats.length) % chats.length];
    if (next) open(next.id);
  }
  const nothing = () => {};
  useChatShortcuts({
    previousChat: () => step(-1),
    nextChat: () => step(1),
    escape: () => {
      if (starting) {
        setStarting(false);
        return true;
      }
      // A dialog or menu over the chat closes itself first.
      if (
        !chatId ||
        document.querySelector('[aria-modal="true"],[role="menu"]')
      )
        return false;
      open(null);
      return true;
    },
    typeIntoComposer: () =>
      document
        .getElementById(WHATSAPP_COMPOSER_ID)
        ?.focus({ preventScroll: true }),
    newChat: () => setStarting(true),
    info: nothing,
    archive: nothing,
    mute: nothing,
    pin: nothing,
    showShortcuts: nothing,
  });

  return (
    <ChatFrame
      paneOpen={Boolean(chatId)}
      list={
        <WhatsAppChatList
          selectedId={chatId}
          onSelect={open}
          filter={filter}
          onFilter={setFilter}
          starting={starting}
          onStarting={setStarting}
          onToast={setToast}
        />
      }
      thread={
        chatId && chat.data ? (
          <WhatsAppConversation
            key={chat.data.id}
            chat={chat.data}
            viewerId={viewerId}
            onBack={back}
            onToast={setToast}
          />
        ) : chatId && chat.isError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-(--chat-bg) p-8 text-center text-(--muted)">
            <p className="m-0">{getApiError(chat.error).message}</p>
            <button
              type="button"
              onClick={() => open(null)}
              className="min-h-11 cursor-pointer border-0 bg-transparent font-semibold text-(--accent-ink) underline"
            >
              Back to chats
            </button>
          </div>
        ) : chatId ? (
          <div className="relative flex flex-1 flex-col bg-(--chat-bg)">
            <div className="h-16 border-b border-solid border-(--chat-line) bg-(--chat-panel)" />
            <ChatThreadSkeleton />
          </div>
        ) : (
          <WhatsAppHome
            onNewChat={() => setStarting(true)}
            onUnanswered={() => {
              setStarting(false);
              setFilter("unanswered");
            }}
            onTemplates={
              can("marketing.manage")
                ? () => void navigate("/marketing/whatsapp/templates")
                : null
            }
          />
        )
      }
    >
      <ToastNotification message={toast} onDismiss={() => setToast(null)} />
    </ChatFrame>
  );
}
