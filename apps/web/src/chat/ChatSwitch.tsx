import { useNavigate } from "react-router";

import { PageTabs } from "../components/PageTabs";
import { productName } from "../routing/routeDescriptors";
import { useWhatsAppUnreadChats } from "../services/whatsapp-chats/whatsapp-chats.summary";

type Side = "chats" | "whatsapp";

/** Over the chat list, for those who answer WhatsApp: the two inboxes. */
export function ChatSwitch({ value }: { value: Side }) {
  const navigate = useNavigate();
  const unread = useWhatsAppUnreadChats(true);
  return (
    <div className="shrink-0 px-3 pb-2">
      <PageTabs<Side>
        label="Chats"
        value={value}
        onChange={(side) => {
          if (side !== value)
            void navigate(side === "whatsapp" ? "/chat/whatsapp" : "/chat");
        }}
        tabs={[
          { value: "chats", label: productName },
          { value: "whatsapp", label: "WhatsApp", count: unread || undefined },
        ]}
        className="w-full [&>button]:flex-1 [&>button]:justify-center [&>button]:pointer-coarse:min-h-11"
      />
    </div>
  );
}
