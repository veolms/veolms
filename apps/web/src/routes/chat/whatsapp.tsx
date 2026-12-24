import { lazy, Suspense } from "react";
import { Navigate } from "react-router";

import type { Route } from "./+types/whatsapp";
import { ChatListSkeleton } from "../../chat/ChatSkeletons";
import { getRouteMeta } from "../../routing/routeDescriptors";
import { useCapabilities } from "../../services/authorization";

// Loaded only for someone allowed in: nobody else downloads it.
const WhatsAppChatPage = lazy(async () => ({
  default: (await import("../../chat/whatsapp/WhatsAppChatPage"))
    .WhatsAppChatPage,
}));

export function meta({ location, matches, params }: Route.MetaArgs) {
  return Object.entries(
    getRouteMeta(matches.at(-1)?.id, params, location.pathname),
  ).map(([name, content]) =>
    name === "title" ? { title: content } : { name, content },
  );
}

export default function WhatsAppChatRoute() {
  const { can, isPending, isSuccess } = useCapabilities();
  if (isSuccess && !can("whatsapp.answer"))
    return <Navigate to="/chat" replace />;
  return isPending ? (
    <ChatListSkeleton />
  ) : (
    <Suspense fallback={<ChatListSkeleton />}>
      <WhatsAppChatPage />
    </Suspense>
  );
}
