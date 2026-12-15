import type {
  ChatPersonCardResponse,
  PublicProfileResponse,
} from "@veolms/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { getApiError } from "../lib/api-error";
import type { NavigateTo } from "../routing/navigation";
import { useCurrentUser } from "../services/auth/auth.queries";
import { authKeys } from "../services/auth/auth.keys";
import { authService } from "../services/auth/auth.service";
import { knownDirectRoomId } from "../services/chat/chat.cache";
import { useChatPersonCard } from "../services/chat/chat.queries";

/** Human-readable explanation when a direct chat cannot be opened. */
export const DIRECT_BLOCKED_REASON: Record<
  NonNullable<ChatPersonCardResponse["messageBlocked"]>,
  string
> = {
  self: "",
  deleted: "This account was deleted.",
  blocked:
    "You can’t message each other while one of you has blocked the other.",
  staffFirst: "Instructors and admins write first; you can reply once they do.",
  notAllowed: "Private chats with this person aren’t allowed here.",
};

/** Who a draft chat is with, shown in its header before their card loads. */
export interface DraftChatPerson {
  id: string;
  name: string;
  avatarUrl: string | null;
}

/** A private chat not started yet: it opens at once, and starts on Send. */
export const draftChatPath = (userId: string) =>
  `/chat?to=${encodeURIComponent(userId)}`;

interface UseStartDirectChatOptions {
  /** Navigate using academy shell router (preserves origin history) when available. */
  onNavigatePage?: NavigateTo | null;
  /** Inside the chat workspace, select an opened room directly. */
  onOpenChat?: (roomId: string) => void;
  /** Inside the chat workspace, open the draft chat directly. */
  onOpenDraft?: (userId: string, person?: DraftChatPerson) => void;
  /** Report a blocked reason or API failure. */
  onError?: (message: string) => void;
}

/**
 * Opens a private chat by user ID or public username, without waiting for
 * the server: your chat with them when this device knows it, else a draft
 * chat (`/chat?to=`) that is created with its first message.
 */
export function useStartDirectChat({
  onNavigatePage,
  onOpenChat,
  onOpenDraft,
  onError,
}: UseStartDirectChatOptions = {}) {
  const queryClient = useQueryClient();
  const routerNavigate = useNavigate();
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);

  const go = useCallback(
    (target: string, leave?: (then: () => void) => void) => {
      const navigateTo = () =>
        onNavigatePage ? onNavigatePage(target) : routerNavigate(target);
      if (leave) leave(navigateTo);
      else navigateTo();
    },
    [onNavigatePage, routerNavigate],
  );

  const openDirectByUserId = useCallback(
    (
      userId: string,
      options?: {
        directRoomId?: string | null;
        leave?: (then: () => void) => void;
        person?: DraftChatPerson;
      },
    ) => {
      const leave = options?.leave ?? ((then: () => void) => then());
      const roomId =
        options?.directRoomId ?? knownDirectRoomId(queryClient, userId);
      if (roomId) {
        if (onOpenChat) leave(() => onOpenChat(roomId));
        else go(`/chat/${roomId}`, leave);
      } else if (onOpenDraft) {
        leave(() => onOpenDraft(userId, options?.person));
      } else {
        go(draftChatPath(userId), leave);
      }
    },
    [go, onOpenChat, onOpenDraft, queryClient],
  );

  const openDirectByUsername = useCallback(
    async (
      username: string,
      options?: {
        leave?: (then: () => void) => void;
      },
    ) => {
      const normalized = username.trim().replace(/^@+/, "").toLowerCase();
      if (!normalized) return;
      setResolvingKey(normalized);
      try {
        const profile = await queryClient.ensureQueryData({
          queryKey: authKeys.publicProfile(normalized),
          queryFn: () => authService.getPublicProfile(normalized),
          staleTime: 60_000,
        });
        if (!profile.id) {
          onError?.("Could not resolve this user's ID to start a chat.");
          return;
        }
        openDirectByUserId(profile.id, options);
      } catch (error) {
        onError?.(getApiError(error).message);
      } finally {
        setResolvingKey((current) => (current === normalized ? null : current));
      }
    },
    [onError, openDirectByUserId, queryClient],
  );

  return {
    openDirectByUserId,
    openDirectByUsername,
    isPending: resolvingKey !== null,
    pendingKey: resolvingKey,
  };
}

/**
 * Resolves direct-message eligibility and action state for a public profile
 * card (shared by the discussion profile preview and the full profile page).
 */
export function useProfileDirectMessage({
  profileId,
  onNavigatePage,
}: {
  profileId?: string | null;
  onNavigatePage?: NavigateTo | null;
}) {
  const { data: currentUser } = useCurrentUser();
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    setHint(null);
  }, [profileId]);

  const canMessage = Boolean(
    currentUser && profileId && currentUser.id !== profileId,
  );
  const personCard = useChatPersonCard(canMessage ? profileId! : null);
  const { openDirectByUserId, isPending } = useStartDirectChat({
    onNavigatePage,
    onError: setHint,
  });

  const blockedMessage =
    personCard.data?.messageBlocked && !personCard.data?.directRoomId
      ? DIRECT_BLOCKED_REASON[personCard.data.messageBlocked]
      : null;

  const startChat = useCallback(
    (leave?: (then: () => void) => void) => {
      if (!profileId || !canMessage) return;
      if (blockedMessage) {
        setHint(blockedMessage);
        return;
      }
      setHint(null);
      openDirectByUserId(profileId, {
        directRoomId: personCard.data?.directRoomId ?? null,
        leave,
      });
    },
    [
      blockedMessage,
      canMessage,
      openDirectByUserId,
      personCard.data?.directRoomId,
      profileId,
    ],
  );

  return {
    canMessage,
    blockedMessage,
    hint,
    isPending,
    startChat,
  };
}
