import { ArrowBendUpLeftIcon as ArrowBendUpLeft } from "@phosphor-icons/react/ArrowBendUpLeft";
import { ChatTextIcon as ChatText } from "@phosphor-icons/react/ChatText";
import { NotePencilIcon as NotePencil } from "@phosphor-icons/react/NotePencil";

import { ChatWelcome, WelcomeAction } from "../ChatWelcome";

/** What the chat area shows with no WhatsApp chat open. */
export function WhatsAppHome({
  onNewChat,
  onUnanswered,
  onTemplates,
}: {
  onNewChat: () => void;
  onUnanswered: () => void;
  /** Only for those who manage them. */
  onTemplates: (() => void) | null;
}) {
  return (
    <ChatWelcome
      whatsapp
      title="WhatsApp Chats"
      text="Reply to everyone who writes to your WhatsApp number. Pick a chat on the left, or message a new number."
      note="Shared with your team. Everyone who answers WhatsApp can read these chats."
    >
      <WelcomeAction
        icon={<NotePencil size={24} />}
        label="New chat"
        onClick={onNewChat}
      />
      <WelcomeAction
        icon={<ArrowBendUpLeft size={24} />}
        label="Unanswered"
        onClick={onUnanswered}
      />
      {onTemplates ? (
        <WelcomeAction
          icon={<ChatText size={24} />}
          label="Templates"
          onClick={onTemplates}
        />
      ) : null}
    </ChatWelcome>
  );
}
