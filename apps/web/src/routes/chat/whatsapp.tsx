import { lazy, Suspense, useState } from "react";
import { Navigate } from "react-router";

import type { Route } from "./+types/whatsapp";
import {
  loadedWhatsAppChatPage,
  loadWhatsAppChatPage,
} from "../../chat/whatsapp/loadWhatsAppChatPage";
import { WhatsAppChatLoading } from "../../chat/whatsapp/WhatsAppChatLoading";
import { getRouteMeta } from "../../routing/routeDescriptors";
import { useCapabilities } from "../../services/authorization";

// Loaded only for someone allowed in: nobody else downloads it.
const LazyWhatsAppChatPage = lazy(loadWhatsAppChatPage);

export function meta({ location, matches, params }: Route.MetaArgs) {
  return Object.entries(
    getRouteMeta(matches.at(-1)?.id, params, location.pathname),
  ).map(([name, content]) =>
    name === "title" ? { title: content } : { name, content },
  );
}

export default function WhatsAppChatRoute() {
  const { can, isPending, isSuccess } = useCapabilities();
  // Chosen once: the switch in Chats has usually fetched it already.
  const [WhatsAppChatPage] = useState(
    () => loadedWhatsAppChatPage() ?? LazyWhatsAppChatPage,
  );
  if (isSuccess && !can("whatsapp.answer"))
    return <Navigate to="/chat" replace />;
  return isPending ? (
    <WhatsAppChatLoading withSwitch={false} />
  ) : (
    <Suspense fallback={<WhatsAppChatLoading withSwitch />}>
      <WhatsAppChatPage />
    </Suspense>
  );
}
